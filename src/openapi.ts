import type { TrackMap, TrackSummary } from "./types";
import { formatDuration, formatKey } from "./normalize";

export function renderLlmsTxt(origin: string): string {
  return `# Songsheet

> Open, read-only Cloudflare edge index of factual music structure, bar grids, instrument activity timelines, and verified original-release artwork references. Zero audio files, zero copyrighted lyric text, zero re-hosted cover binaries.

Base URL: ${origin}
OpenAPI spec: ${origin}/openapi.json

## Why this exists
Music players, DJ engines, and AI agents repeatedly recompute the same factual measurements (BPM, key, downbeat bars, section boundaries, vocal-active windows) and repeatedly trip over bad compilation album covers ("Greatest Hits", "Feel-Good Jams", "Classic Rock 100 Epic Songs"). Songsheet hosts the factual index at the edge so any app or agent can look up a recording in milliseconds without running GPUs or scraping catalogs.

## Identification & etiquette
- Send \`X-Client: <app-or-agent-name>/<version>\` (or a descriptive \`User-Agent\`) so usage analytics reflect who relies on the index.
- All public GET routes support CORS (\`*\`), require no API key, and accept \`Accept: text/markdown\` or \`?format=md\` for compact token-efficient Markdown output.

## Endpoints

### 1. Universal recording lookup (recommended first call)
GET ${origin}/v1/lookup?isrc=...&sha256=...&fingerprint=...&artist=...&title=...&album=...&albumArtist=...&coverSha256=...&include=map
- Lookup precedence: \`fingerprint\` (AcoustID) -> \`sha256\` -> \`isrc\` -> normalized \`artist\` + \`title\` (+ optional \`durationMs\`).
- Pass \`include=map\` to inline the full timing/structure JSON; omit for a lightweight summary + \`mapUrl\`.
- Also runs \`artworkCheck\` automatically if \`coverSha256\` or \`album\`/\`albumArtist\` is supplied.

### 2. Fast artwork & compilation verification
GET ${origin}/v1/artwork/check?artist=...&title=...&album=...&albumArtist=...&coverSha256=...&isrc=...&sha256=...
- Returns \`status\`: \`"replace"\` (known bad compilation cover or verified better release), \`"verified"\` (matches verified original release), \`"review"\` (looks like a compilation but no verified replacement yet), or \`"unknown"\`.
- Includes \`canonical: { artist, album, coverUrl, provider, page, isrc }\` when a verified studio release is known.

### 3. Search & filter catalog
GET ${origin}/v1/tracks?q=linkin&bpmMin=95&bpmMax=115&key=a&mode=minor&verifiedCover=1&limit=24&offset=0
- Filter by free-text query, artist, BPM range, musical key/mode, or verified release status.

### 4. Full factual songsheet (timeline JSON)
GET ${origin}/v1/tracks/{id}
- \`{id}\` can be a Songsheet ID, ISRC, or audio SHA-256.
- Returns \`rhythm\` (\`bpm\`, \`bars\`, \`beats\`), \`key\`, \`structure\` (\`sections\`, \`phrases\`, \`segments\`), \`instruments\` (\`ranges\` and 500 ms \`activity\` curves for \`vocal\`, \`drum\`, \`bass\`, \`other\`), \`loudness\`, \`pace\`, and optional \`lyricsTiming\` (timestamps linked to \`lrclibId\`, never lyric text).

### 5. Verified compilation cover corrections
GET ${origin}/v1/artwork/corrections?q=...&limit=50&offset=0
- Lists verified original-release corrections and bad compilation-cover hashes.

### 6. Live catalog & usage analytics
GET ${origin}/v1/stats
- Returns catalog coverage counts, lookup hit rate, and 30-day usage broken down by endpoint and client.

## Legal & privacy boundary
- Never stores audio files, copyrighted lyric text, or re-hosted cover JPEGs.
- Write routes (\`POST /v1/tracks\`, \`POST /v1/artwork/corrections\`) require a Bearer token and mechanically reject payloads containing lyric text fields.
`;
}

export function buildOpenApi(origin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Songsheet API",
      version: "1.0.0",
      description:
        "Open edge index of factual music timing, structure, instrument activity timelines, and verified original-release artwork metadata. No audio, no copyrighted lyric text.",
    },
    servers: [{ url: origin }],
    paths: {
      "/v1/lookup": {
        get: {
          operationId: "lookupTrack",
          summary: "Look up a recording by fingerprint, SHA-256, ISRC, or artist/title",
          parameters: [
            { name: "fingerprint", in: "query", schema: { type: "string" } },
            { name: "sha256", in: "query", schema: { type: "string" } },
            { name: "isrc", in: "query", schema: { type: "string" } },
            { name: "artist", in: "query", schema: { type: "string" } },
            { name: "title", in: "query", schema: { type: "string" } },
            { name: "album", in: "query", schema: { type: "string" } },
            { name: "albumArtist", in: "query", schema: { type: "string" } },
            { name: "coverSha256", in: "query", schema: { type: "string" } },
            { name: "durationMs", in: "query", schema: { type: "integer" } },
            {
              name: "include",
              in: "query",
              schema: { type: "string", enum: ["map"] },
            },
            {
              name: "format",
              in: "query",
              schema: { type: "string", enum: ["json", "md"] },
            },
          ],
          responses: {
            "200": { description: "Lookup result with optional inline songsheet map and artwork check" },
          },
        },
      },
      "/v1/artwork/check": {
        get: {
          operationId: "checkArtwork",
          summary: "Check whether a track cover is a known compilation cover and fetch verified original release",
          parameters: [
            { name: "coverSha256", in: "query", schema: { type: "string" } },
            { name: "isrc", in: "query", schema: { type: "string" } },
            { name: "sha256", in: "query", schema: { type: "string" } },
            { name: "artist", in: "query", schema: { type: "string" } },
            { name: "title", in: "query", schema: { type: "string" } },
            { name: "album", in: "query", schema: { type: "string" } },
            { name: "albumArtist", in: "query", schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Verification verdict and optional canonical release" },
          },
        },
      },
      "/v1/artwork/corrections": {
        get: {
          operationId: "listArtworkCorrections",
          summary: "List verified original-release corrections and bad compilation cover hashes",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 50 } },
            { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
          ],
          responses: { "200": { description: "Paginated artwork corrections" } },
        },
      },
      "/v1/tracks": {
        get: {
          operationId: "searchTracks",
          summary: "Search and filter indexed tracks",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "artist", in: "query", schema: { type: "string" } },
            { name: "key", in: "query", schema: { type: "string" } },
            { name: "mode", in: "query", schema: { type: "string", enum: ["major", "minor"] } },
            { name: "bpmMin", in: "query", schema: { type: "number" } },
            { name: "bpmMax", in: "query", schema: { type: "number" } },
            { name: "verifiedCover", in: "query", schema: { type: "integer", enum: [0, 1] } },
            { name: "limit", in: "query", schema: { type: "integer", default: 24, maximum: 100 } },
            { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "md"] } },
          ],
          responses: { "200": { description: "Paginated track summaries" } },
        },
      },
      "/v1/tracks/{id}": {
        get: {
          operationId: "getTrackMap",
          summary: "Fetch full factual timing, structure, and instrument map for a track",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "md"] } },
          ],
          responses: {
            "200": { description: "Full songsheet JSON or Markdown summary" },
            "404": { description: "Track not found" },
          },
        },
      },
      "/v1/stats": {
        get: {
          operationId: "getStats",
          summary: "Catalog coverage counts and 30-day usage analytics by endpoint and client",
          responses: { "200": { description: "Catalog and usage analytics" } },
        },
      },
    },
  };
}

export function trackListToMarkdown(
  tracks: TrackSummary[],
  total: number,
  origin: string,
): string {
  const lines = [
    `# Songsheet Tracks (${tracks.length} of ${total})`,
    "",
    "| Title | Artist | BPM | Key | Duration | Verified Release | Map |",
    "| --- | --- | ---: | --- | ---: | --- | --- |",
  ];
  for (const t of tracks) {
    const k = t.key ? formatKey(t.key.tonic, t.key.mode) ?? "-" : "-";
    const rel = t.release?.verified ? `${t.release.album} (verified)` : t.release?.album ?? "-";
    lines.push(
      `| ${t.title.replace(/\|/g, "/")} | ${t.artist.replace(/\|/g, "/")} | ${t.bpm ? Math.round(t.bpm) : "-"} | ${k} | ${formatDuration(t.durationMs)} | ${rel.replace(/\|/g, "/")} | ${origin}/v1/tracks/${encodeURIComponent(t.id)} |`,
    );
  }
  return lines.join("\n") + "\n";
}

export function trackDetailToMarkdown(
  summary: TrackSummary,
  map: TrackMap | null,
  origin: string,
): string {
  const k = summary.key ? formatKey(summary.key.tonic, summary.key.mode) : "Unknown";
  const lines = [
    `# ${summary.title} by ${summary.artist}`,
    "",
    `- **ID:** \`${summary.id}\``,
    `- **ISRC:** ${summary.isrc ?? "none"}`,
    `- **Duration:** ${formatDuration(summary.durationMs)} (${summary.durationMs} ms)`,
    `- **Tempo:** ${summary.bpm ? `${summary.bpm} BPM` : "unknown"}`,
    `- **Key:** ${k}`,
    `- **Loudness:** ${summary.loudnessLufs !== null ? `${summary.loudnessLufs} LUFS` : "unknown"}`,
    `- **Sections / Bars:** ${summary.sectionCount ?? 0} sections, ${summary.barCount ?? 0} bars`,
    `- **JSON:** ${origin}/v1/tracks/${encodeURIComponent(summary.id)}`,
  ];
  if (summary.release) {
    lines.push(
      `- **Release:** ${summary.release.album} by ${summary.release.artist}${summary.release.verified ? " (verified)" : ""}`,
    );
    if (summary.release.coverUrl) {
      lines.push(`- **Canonical cover URL:** ${summary.release.coverUrl}`);
    }
  }
  if (map?.structure?.sections?.length) {
    lines.push("", "## Sections (seconds)");
    map.structure.sections.forEach(([s, e], i) => {
      lines.push(`- Section ${i + 1}: ${s.toFixed(2)}s to ${e.toFixed(2)}s`);
    });
  }
  if (map?.instruments?.ranges?.vocal?.length) {
    lines.push("", "## Vocal-active spans (seconds)");
    map.instruments.ranges.vocal.forEach(([s, e]) => {
      lines.push(`- ${s.toFixed(2)}s to ${e.toFixed(2)}s`);
    });
  }
  return lines.join("\n") + "\n";
}
