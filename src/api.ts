import { readStats } from "./analytics";
import {
  findForbiddenLyricField,
  isQuestionableRelease,
  normalizeText,
  wantsMarkdown,
} from "./normalize";
import { trackDetailToMarkdown, trackListToMarkdown } from "./openapi";
import type {
  ArtworkCheckResponse,
  ArtworkCorrectionRow,
  Env,
  TrackMap,
  TrackRow,
  TrackSummary,
} from "./types";

export function toSummary(row: TrackRow, origin: string): TrackSummary {
  return {
    id: row.id,
    isrc: row.isrc,
    sha256: row.sha256,
    fingerprint: row.fingerprint,
    title: row.title,
    artist: row.artist,
    durationMs: row.duration_ms,
    bpm: row.bpm,
    key: row.key_tonic && row.key_mode ? { tonic: row.key_tonic, mode: row.key_mode } : null,
    loudnessLufs: row.loudness_lufs,
    sectionCount: row.section_count,
    barCount: row.bar_count,
    vocalMs: row.vocal_ms,
    hasMap: row.has_map === 1,
    hasLyricsTiming: row.has_lyrics_timing === 1,
    release: row.release_album
      ? {
          album: row.release_album,
          artist: row.release_artist || row.artist,
          date: row.release_date,
          coverUrl: row.cover_url,
          coverProvider: row.cover_provider,
          coverPage: row.cover_page,
          verified: row.cover_verified === 1,
        }
      : null,
    engine: row.engine,
    mapUrl: row.has_map === 1 ? `${origin}/v1/tracks/${encodeURIComponent(row.id)}` : null,
    updatedAt: row.updated_at,
  };
}

function isAuthorized(request: Request, env: Env): boolean {
  const secret = env.SONGSHEET_WRITE_TOKEN;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return false;
  return auth.slice(7) === secret;
}

export async function runArtworkCheck(
  db: D1Database,
  params: {
    coverSha256?: string | null;
    isrc?: string | null;
    sha256?: string | null;
    artist?: string | null;
    title?: string | null;
    album?: string | null;
    albumArtist?: string | null;
  },
): Promise<{ result: ArtworkCheckResponse; hit: boolean }> {
  const coverSha256 = params.coverSha256?.trim().toLowerCase() || null;
  const isrc = params.isrc?.trim().toUpperCase() || null;
  const sha256 = params.sha256?.trim().toLowerCase() || null;
  const normArtist = normalizeText(params.artist);
  const normTitle = normalizeText(params.title);
  const normAlbum = normalizeText(params.album);

  // 1. Exact known bad compilation cover hash + track match (or sole hash match)
  if (coverSha256) {
    const hashMatches = await db
      .prepare(`SELECT * FROM artwork_corrections WHERE bad_cover_sha256 = ? LIMIT 25`)
      .bind(coverSha256)
      .all<ArtworkCorrectionRow>();
    const rows = hashMatches.results ?? [];
    if (rows.length > 0) {
      const exactTrack =
        rows.find(
          (r) =>
            (isrc && r.isrc === isrc) ||
            (sha256 && r.audio_sha256 === sha256) ||
            (normArtist && normTitle && r.norm_artist === normArtist && r.norm_title === normTitle),
        ) ?? (rows.length === 1 && !normTitle ? rows[0] : null);
      if (exactTrack) {
        return {
          hit: true,
          result: {
            status: "replace",
            reason: `Known compilation cover (${exactTrack.bad_album || "compilation"}) replaced with verified original release`,
            matchedBy: "bad_cover_sha256",
            canonical: {
              artist: exactTrack.canonical_artist,
              album: exactTrack.canonical_album,
              coverUrl: exactTrack.cover_url,
              provider: exactTrack.cover_provider,
              page: exactTrack.cover_page,
              isrc: exactTrack.isrc,
            },
          },
        };
      }
      // Bad compilation cover hash seen on another track, but we don't know this track's original release yet
      const badLabel = rows[0].bad_album || "compilation";
      // Still try to resolve canonical release by ISRC / artist+title below before returning review
      const fallback = await lookupCorrectionOrTrack(db, { isrc, sha256, normArtist, normTitle });
      if (fallback) {
        return {
          hit: true,
          result: {
            status: "replace",
            reason: `Known compilation cover (${badLabel}) replaced with verified release`,
            matchedBy: "bad_cover_sha256",
            canonical: fallback,
          },
        };
      }
      return {
        hit: true,
        result: {
          status: "review",
          reason: `Matches known compilation cover hash (${badLabel}), original release not yet indexed`,
          matchedBy: "bad_cover_sha256",
          canonical: null,
        },
      };
    }
  }

  // 2. Direct correction lookup by audio SHA-256, ISRC, or artist+title
  let correction: ArtworkCorrectionRow | null = null;
  let matchedBy: ArtworkCheckResponse["matchedBy"] = null;

  if (sha256) {
    correction = await db
      .prepare(`SELECT * FROM artwork_corrections WHERE audio_sha256 = ? LIMIT 1`)
      .bind(sha256)
      .first<ArtworkCorrectionRow>();
    if (correction) matchedBy = "audio_sha256";
  }
  if (!correction && isrc) {
    correction = await db
      .prepare(`SELECT * FROM artwork_corrections WHERE isrc = ? LIMIT 1`)
      .bind(isrc)
      .first<ArtworkCorrectionRow>();
    if (correction) matchedBy = "isrc";
  }
  if (!correction && normArtist && normTitle) {
    correction = await db
      .prepare(
        `SELECT * FROM artwork_corrections WHERE norm_artist = ? AND norm_title = ? LIMIT 1`,
      )
      .bind(normArtist, normTitle)
      .first<ArtworkCorrectionRow>();
    if (correction) matchedBy = "artist_title";
  }

  if (correction) {
    const alreadyCanonical =
      normAlbum &&
      normalizeText(correction.canonical_album) === normAlbum &&
      !isQuestionableRelease(params.album, params.artist, params.albumArtist);
    return {
      hit: true,
      result: {
        status: alreadyCanonical ? "verified" : "replace",
        reason: alreadyCanonical
          ? "Matches verified original studio release"
          : `Verified original release available (${correction.canonical_album})`,
        matchedBy,
        canonical: {
          artist: correction.canonical_artist,
          album: correction.canonical_album,
          coverUrl: correction.cover_url,
          provider: correction.cover_provider,
          page: correction.cover_page,
          isrc: correction.isrc,
        },
      },
    };
  }

  // 3. Check verified or catalog track release in tracks table
  const canonical = await lookupCorrectionOrTrack(db, { isrc, sha256, normArtist, normTitle });
  if (canonical) {
    const suspicious = isQuestionableRelease(params.album, params.artist, params.albumArtist);
    return {
      hit: true,
      result: {
        status: suspicious || !normAlbum ? "replace" : "verified",
        reason: suspicious
          ? `Suspicious compilation metadata replaced with indexed studio release (${canonical.album})`
          : "Indexed release metadata found",
        matchedBy: sha256 ? "audio_sha256" : isrc ? "isrc" : "artist_title",
        canonical,
      },
    };
  }

  // 4. Pure heuristic fallback when track isn't in index
  if (isQuestionableRelease(params.album, params.artist, params.albumArtist)) {
    return {
      hit: false,
      result: {
        status: "review",
        reason: "Album or album artist looks like a compilation",
        matchedBy: "heuristic",
        canonical: null,
      },
    };
  }

  return {
    hit: false,
    result: {
      status: "unknown",
      reason: "No verified release record yet",
      matchedBy: null,
      canonical: null,
    },
  };
}

async function lookupCorrectionOrTrack(
  db: D1Database,
  q: { isrc: string | null; sha256: string | null; normArtist: string; normTitle: string },
): Promise<ArtworkCheckResponse["canonical"]> {
  let track: TrackRow | null = null;
  if (q.sha256) {
    track = await db
      .prepare(`SELECT * FROM tracks WHERE sha256 = ? AND cover_url IS NOT NULL LIMIT 1`)
      .bind(q.sha256)
      .first<TrackRow>();
  }
  if (!track && q.isrc) {
    track = await db
      .prepare(`SELECT * FROM tracks WHERE isrc = ? AND cover_url IS NOT NULL LIMIT 1`)
      .bind(q.isrc)
      .first<TrackRow>();
  }
  if (!track && q.normArtist && q.normTitle) {
    track = await db
      .prepare(
        `SELECT * FROM tracks WHERE norm_artist = ? AND norm_title = ? AND cover_url IS NOT NULL ORDER BY cover_verified DESC LIMIT 1`,
      )
      .bind(q.normArtist, q.normTitle)
      .first<TrackRow>();
  }
  if (!track || !track.cover_url || !track.release_album) return null;
  return {
    artist: track.release_artist || track.artist,
    album: track.release_album,
    coverUrl: track.cover_url,
    provider: track.cover_provider || "catalog",
    page: track.cover_page,
    isrc: track.isrc,
  };
}

export async function handleApi(
  request: Request,
  url: URL,
  env: Env,
): Promise<{ response: Response; endpoint: string; hit: boolean }> {
  const origin = url.origin;
  const path = url.pathname;
  const method = request.method;

  const json = (data: unknown, status = 200, cache = "public, max-age=60") =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": cache,
      },
    });

  const md = (text: string, status = 200, cache = "public, max-age=60") =>
    new Response(text, {
      status,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "cache-control": cache,
      },
    });

  if (path === "/v1/health" && method === "GET") {
    return {
      endpoint: "/v1/health",
      hit: true,
      response: json({ ok: true, service: "songsheet", version: "1.0.0" }, 200, "no-store"),
    };
  }

  if (path === "/v1/stats" && method === "GET") {
    const stats = await readStats(env.DB);
    return {
      endpoint: "/v1/stats",
      hit: true,
      response: json(stats, 200, "public, max-age=15"),
    };
  }

  if (path === "/v1/artwork/check" && method === "GET") {
    const { result, hit } = await runArtworkCheck(env.DB, {
      coverSha256: url.searchParams.get("coverSha256"),
      isrc: url.searchParams.get("isrc"),
      sha256: url.searchParams.get("sha256"),
      artist: url.searchParams.get("artist"),
      title: url.searchParams.get("title"),
      album: url.searchParams.get("album"),
      albumArtist: url.searchParams.get("albumArtist"),
    });
    if (wantsMarkdown(request, url)) {
      const lines = [
        `# Artwork Check: ${result.status.toUpperCase()}`,
        `- **Reason:** ${result.reason}`,
        `- **Matched by:** ${result.matchedBy ?? "none"}`,
      ];
      if (result.canonical) {
        lines.push(
          `- **Canonical release:** ${result.canonical.album} by ${result.canonical.artist}`,
          `- **Cover URL:** ${result.canonical.coverUrl}`,
          `- **Provider:** ${result.canonical.provider}`,
        );
      }
      return { endpoint: "/v1/artwork/check", hit, response: md(lines.join("\n") + "\n") };
    }
    return { endpoint: "/v1/artwork/check", hit, response: json(result, 200, "public, max-age=300") };
  }

  if (path === "/v1/artwork/corrections" && method === "GET") {
    const q = normalizeText(url.searchParams.get("q"));
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

    const where = q
      ? `WHERE norm_artist LIKE ? OR norm_title LIKE ? OR LOWER(canonical_album) LIKE ? OR LOWER(COALESCE(bad_album,'')) LIKE ?`
      : "";
    const binds = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : [];

    const [rowsRes, countRes] = await Promise.all([
      env.DB.prepare(
        `SELECT * FROM artwork_corrections ${where} ORDER BY canonical_artist ASC, canonical_album ASC, track_title ASC LIMIT ? OFFSET ?`,
      )
        .bind(...binds, limit, offset)
        .all<ArtworkCorrectionRow>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM artwork_corrections ${where}`)
        .bind(...binds)
        .first<{ total: number }>(),
    ]);

    const items = (rowsRes.results ?? []).map((r) => ({
      id: r.id,
      trackTitle: r.track_title,
      isrc: r.isrc,
      audioSha256: r.audio_sha256,
      durationMs: r.duration_ms,
      bad: {
        album: r.bad_album,
        artist: r.bad_artist,
        coverSha256: r.bad_cover_sha256,
        reason: r.reason,
      },
      canonical: {
        artist: r.canonical_artist,
        album: r.canonical_album,
        coverUrl: r.cover_url,
        provider: r.cover_provider,
        page: r.cover_page,
      },
    }));

    return {
      endpoint: "/v1/artwork/corrections",
      hit: items.length > 0,
      response: json({ total: countRes?.total ?? 0, limit, offset, items }, 200, "public, max-age=120"),
    };
  }

  if (path === "/v1/lookup" && method === "GET") {
    const fingerprint = url.searchParams.get("fingerprint")?.trim() || null;
    const sha256 = url.searchParams.get("sha256")?.trim().toLowerCase() || null;
    const isrc = url.searchParams.get("isrc")?.trim().toUpperCase() || null;
    const artist = url.searchParams.get("artist")?.trim() || null;
    const title = url.searchParams.get("title")?.trim() || null;
    const album = url.searchParams.get("album")?.trim() || null;
    const albumArtist = url.searchParams.get("albumArtist")?.trim() || null;
    const coverSha256 = url.searchParams.get("coverSha256")?.trim().toLowerCase() || null;
    const durationMs = Number(url.searchParams.get("durationMs")) || null;
    const includeMap = url.searchParams.get("include") === "map";

    let row: TrackRow | null = null;
    let matchBy: string | null = null;

    if (fingerprint) {
      row = await env.DB.prepare(`SELECT * FROM tracks WHERE fingerprint = ? LIMIT 1`)
        .bind(fingerprint)
        .first<TrackRow>();
      if (row) matchBy = "fingerprint";
    }
    if (!row && sha256) {
      row = await env.DB.prepare(`SELECT * FROM tracks WHERE sha256 = ? LIMIT 1`)
        .bind(sha256)
        .first<TrackRow>();
      if (row) matchBy = "sha256";
    }
    if (!row && isrc) {
      row = await env.DB.prepare(
        `SELECT * FROM tracks WHERE isrc = ? ORDER BY has_map DESC, cover_verified DESC LIMIT 1`,
      )
        .bind(isrc)
        .first<TrackRow>();
      if (row) matchBy = "isrc";
    }
    if (!row && artist && title) {
      const na = normalizeText(artist);
      const nt = normalizeText(title);
      if (durationMs) {
        row = await env.DB.prepare(
          `SELECT * FROM tracks WHERE norm_artist = ? AND norm_title = ? ORDER BY ABS(duration_ms - ?) ASC, has_map DESC LIMIT 1`,
        )
          .bind(na, nt, durationMs)
          .first<TrackRow>();
      } else {
        row = await env.DB.prepare(
          `SELECT * FROM tracks WHERE norm_artist = ? AND norm_title = ? ORDER BY has_map DESC, cover_verified DESC LIMIT 1`,
        )
          .bind(na, nt)
          .first<TrackRow>();
      }
      if (row) matchBy = "artist_title";
    }

    const artworkCheck =
      coverSha256 || album || albumArtist || isrc || sha256 || (artist && title)
        ? (
            await runArtworkCheck(env.DB, {
              coverSha256,
              isrc: isrc ?? row?.isrc,
              sha256: sha256 ?? row?.sha256,
              artist: artist ?? row?.artist,
              title: title ?? row?.title,
              album,
              albumArtist,
            })
          ).result
        : null;

    const summary = row ? toSummary(row, origin) : null;
    let map: TrackMap | null = null;
    if (includeMap && row?.r2_key) {
      const obj = await env.DATA.get(row.r2_key);
      if (obj) map = (await obj.json()) as TrackMap;
    }

    if (wantsMarkdown(request, url)) {
      if (!summary) {
        return {
          endpoint: "/v1/lookup",
          hit: false,
          response: md(`# Lookup Miss\nNo recording matched the supplied identifiers.\n`),
        };
      }
      return {
        endpoint: "/v1/lookup",
        hit: true,
        response: md(trackDetailToMarkdown(summary, map, origin)),
      };
    }

    return {
      endpoint: "/v1/lookup",
      hit: !!summary || artworkCheck?.status === "replace" || artworkCheck?.status === "verified",
      response: json(
        {
          hit: !!summary,
          matchBy,
          track: summary,
          artworkCheck,
          ...(includeMap ? { map } : {}),
        },
        200,
        "public, max-age=120",
      ),
    };
  }

  if (path === "/v1/tracks" && method === "GET") {
    const q = normalizeText(url.searchParams.get("q"));
    const artist = normalizeText(url.searchParams.get("artist"));
    const key = url.searchParams.get("key")?.trim().toLowerCase() || null;
    const mode = url.searchParams.get("mode")?.trim().toLowerCase() || null;
    const bpmMin = Number(url.searchParams.get("bpmMin")) || null;
    const bpmMax = Number(url.searchParams.get("bpmMax")) || null;
    const verifiedCover = url.searchParams.get("verifiedCover");
    const hasMap = url.searchParams.get("hasMap");
    const sort = url.searchParams.get("sort") || "featured";
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 24));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

    const clauses: string[] = [];
    const binds: unknown[] = [];

    if (q) {
      clauses.push(
        `(norm_title LIKE ? OR norm_artist LIKE ? OR LOWER(COALESCE(release_album,'')) LIKE ? OR LOWER(COALESCE(isrc,'')) = ?)`,
      );
      binds.push(`%${q}%`, `%${q}%`, `%${q}%`, q);
    }
    if (artist) {
      clauses.push(`norm_artist LIKE ?`);
      binds.push(`%${artist}%`);
    }
    if (key) {
      clauses.push(`LOWER(key_tonic) = ?`);
      binds.push(key);
    }
    if (mode === "major" || mode === "minor") {
      clauses.push(`LOWER(key_mode) = ?`);
      binds.push(mode);
    }
    if (bpmMin) {
      clauses.push(`bpm >= ?`);
      binds.push(bpmMin);
    }
    if (bpmMax) {
      clauses.push(`bpm <= ?`);
      binds.push(bpmMax);
    }
    if (verifiedCover === "1" || verifiedCover === "true") {
      clauses.push(`cover_verified = 1`);
    }
    if (hasMap === "1" || hasMap === "true") {
      clauses.push(`has_map = 1`);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderBy =
      sort === "bpm"
        ? `ORDER BY bpm ASC, title ASC`
        : sort === "artist"
          ? `ORDER BY norm_artist ASC, norm_title ASC`
          : sort === "title"
            ? `ORDER BY norm_title ASC, norm_artist ASC`
            : sort === "recent"
              ? `ORDER BY updated_at DESC`
              : `ORDER BY cover_verified DESC, CASE WHEN cover_url IS NOT NULL THEN 1 ELSE 0 END DESC, has_map DESC, section_count DESC, norm_artist ASC`;

    const [rowsRes, countRes] = await Promise.all([
      env.DB.prepare(`SELECT * FROM tracks ${where} ${orderBy} LIMIT ? OFFSET ?`)
        .bind(...binds, limit, offset)
        .all<TrackRow>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM tracks ${where}`)
        .bind(...binds)
        .first<{ total: number }>(),
    ]);

    const tracks = (rowsRes.results ?? []).map((r) => toSummary(r, origin));
    const total = countRes?.total ?? 0;

    if (wantsMarkdown(request, url)) {
      return {
        endpoint: "/v1/tracks",
        hit: tracks.length > 0,
        response: md(trackListToMarkdown(tracks, total, origin)),
      };
    }

    return {
      endpoint: "/v1/tracks",
      hit: tracks.length > 0,
      response: json({ total, limit, offset, tracks }, 200, "public, max-age=60"),
    };
  }

  if (path.startsWith("/v1/tracks/") && method === "GET") {
    const id = decodeURIComponent(path.slice("/v1/tracks/".length)).trim();
    if (!id) return { endpoint: "/v1/tracks/:id", hit: false, response: json({ error: "Missing id" }, 400) };

    const row = await env.DB.prepare(
      `SELECT * FROM tracks WHERE id = ? OR isrc = ? OR sha256 = ? OR fingerprint = ? LIMIT 1`,
    )
      .bind(id, id.toUpperCase(), id.toLowerCase(), id)
      .first<TrackRow>();

    if (!row) {
      return {
        endpoint: "/v1/tracks/:id",
        hit: false,
        response: json({ error: "Track not found", id }, 404, "public, max-age=30"),
      };
    }

    const summary = toSummary(row, origin);
    let map: TrackMap | null = null;
    if (row.r2_key) {
      const obj = await env.DATA.get(row.r2_key);
      if (obj) map = (await obj.json()) as TrackMap;
    }

    const corrections = await env.DB.prepare(
      `SELECT bad_album, bad_cover_sha256, reason FROM artwork_corrections WHERE isrc = ? OR audio_sha256 = ? OR (norm_artist = ? AND norm_title = ?) LIMIT 5`,
    )
      .bind(row.isrc ?? "", row.sha256 ?? "", row.norm_artist, row.norm_title)
      .all<{ bad_album: string | null; bad_cover_sha256: string | null; reason: string }>();

    if (wantsMarkdown(request, url)) {
      return {
        endpoint: "/v1/tracks/:id",
        hit: true,
        response: md(trackDetailToMarkdown(summary, map, origin)),
      };
    }

    return {
      endpoint: "/v1/tracks/:id",
      hit: true,
      response: json(
        {
          schema: "songsheet/v1",
          track: summary,
          flaggedCompilations: corrections.results ?? [],
          map,
        },
        200,
        "public, max-age=300",
      ),
    };
  }

  // Authenticated write routes (copyright-checked)
  if (path === "/v1/tracks" && method === "POST") {
    if (!isAuthorized(request, env)) {
      return { endpoint: "/v1/tracks:write", hit: false, response: json({ error: "Unauthorized" }, 401, "no-store") };
    }
    const body = (await request.json()) as Record<string, unknown>;
    const items = Array.isArray(body.tracks) ? body.tracks : [body];
    if (items.length > 50) {
      return { endpoint: "/v1/tracks:write", hit: false, response: json({ error: "Max 50 tracks per batch" }, 400, "no-store") };
    }
    for (const item of items) {
      const forbidden = findForbiddenLyricField(item);
      if (forbidden) {
        return {
          endpoint: "/v1/tracks:write",
          hit: false,
          response: json(
            { error: `Rejected: copyrighted lyric text field "${forbidden}" is not allowed in Songsheet` },
            400,
            "no-store",
          ),
        };
      }
    }

    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    for (const raw of items as Array<Record<string, any>>) {
      const id = String(raw.id || raw.isrc || raw.sha256 || "").trim();
      const title = String(raw.title || "").trim();
      const artist = String(raw.artist || "").trim();
      if (!id || !title || !artist) continue;

      let r2Key: string | null = null;
      if (raw.map && typeof raw.map === "object") {
        r2Key = `maps/${id}.json`;
        await env.DATA.put(r2Key, JSON.stringify(raw.map), {
          httpMetadata: { contentType: "application/json; charset=utf-8" },
        });
      }

      const rel = raw.release && typeof raw.release === "object" ? raw.release : null;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO tracks (
            id, isrc, sha256, fingerprint, title, artist, norm_title, norm_artist,
            duration_ms, bpm, key_tonic, key_mode, loudness_lufs, section_count, bar_count,
            vocal_ms, has_map, has_lyrics_timing, r2_key, release_album, release_artist,
            release_date, cover_url, cover_provider, cover_page, cover_verified, engine, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            isrc = COALESCE(excluded.isrc, tracks.isrc),
            sha256 = COALESCE(excluded.sha256, tracks.sha256),
            fingerprint = COALESCE(excluded.fingerprint, tracks.fingerprint),
            bpm = COALESCE(excluded.bpm, tracks.bpm),
            key_tonic = COALESCE(excluded.key_tonic, tracks.key_tonic),
            key_mode = COALESCE(excluded.key_mode, tracks.key_mode),
            loudness_lufs = COALESCE(excluded.loudness_lufs, tracks.loudness_lufs),
            section_count = COALESCE(excluded.section_count, tracks.section_count),
            bar_count = COALESCE(excluded.bar_count, tracks.bar_count),
            vocal_ms = COALESCE(excluded.vocal_ms, tracks.vocal_ms),
            has_map = MAX(tracks.has_map, excluded.has_map),
            has_lyrics_timing = MAX(tracks.has_lyrics_timing, excluded.has_lyrics_timing),
            r2_key = COALESCE(excluded.r2_key, tracks.r2_key),
            release_album = COALESCE(excluded.release_album, tracks.release_album),
            release_artist = COALESCE(excluded.release_artist, tracks.release_artist),
            release_date = COALESCE(excluded.release_date, tracks.release_date),
            cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
            cover_provider = COALESCE(excluded.cover_provider, tracks.cover_provider),
            cover_page = COALESCE(excluded.cover_page, tracks.cover_page),
            cover_verified = MAX(tracks.cover_verified, excluded.cover_verified),
            engine = COALESCE(excluded.engine, tracks.engine),
            updated_at = excluded.updated_at`,
        ).bind(
          id,
          raw.isrc ? String(raw.isrc).toUpperCase() : null,
          raw.sha256 ? String(raw.sha256).toLowerCase() : null,
          raw.fingerprint ? String(raw.fingerprint) : null,
          title,
          artist,
          normalizeText(title),
          normalizeText(artist),
          Number(raw.durationMs) || 0,
          raw.bpm !== undefined && raw.bpm !== null ? Number(raw.bpm) : null,
          raw.key?.tonic ?? raw.keyTonic ?? null,
          raw.key?.mode ?? raw.keyMode ?? null,
          raw.loudnessLufs !== undefined && raw.loudnessLufs !== null ? Number(raw.loudnessLufs) : null,
          raw.sectionCount !== undefined && raw.sectionCount !== null ? Number(raw.sectionCount) : null,
          raw.barCount !== undefined && raw.barCount !== null ? Number(raw.barCount) : null,
          raw.vocalMs !== undefined && raw.vocalMs !== null ? Number(raw.vocalMs) : null,
          r2Key ? 1 : 0,
          raw.map?.lyricsTiming ? 1 : 0,
          r2Key,
          rel?.album ?? null,
          rel?.artist ?? null,
          rel?.date ?? null,
          rel?.coverUrl ?? null,
          rel?.coverProvider ?? null,
          rel?.coverPage ?? null,
          rel?.verified ? 1 : 0,
          raw.engine ?? null,
          now,
        ),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
    return {
      endpoint: "/v1/tracks:write",
      hit: true,
      response: json({ ok: true, upserted: stmts.length }, 200, "no-store"),
    };
  }

  if (path === "/v1/artwork/corrections" && method === "POST") {
    if (!isAuthorized(request, env)) {
      return { endpoint: "/v1/artwork:write", hit: false, response: json({ error: "Unauthorized" }, 401, "no-store") };
    }
    const body = (await request.json()) as Record<string, unknown>;
    const items = Array.isArray(body.corrections) ? body.corrections : [body];
    if (items.length > 200) {
      return { endpoint: "/v1/artwork:write", hit: false, response: json({ error: "Max 200 corrections per batch" }, 400, "no-store") };
    }
    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    for (const raw of items as Array<Record<string, any>>) {
      const id = String(raw.id || "").trim();
      if (!id || !raw.trackTitle || !raw.canonicalArtist || !raw.canonicalAlbum || !raw.coverUrl) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO artwork_corrections (
            id, bad_cover_sha256, bad_album, bad_artist, track_title, norm_title, norm_artist,
            isrc, audio_sha256, duration_ms, canonical_artist, canonical_album, cover_url,
            cover_provider, cover_page, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            canonical_artist = excluded.canonical_artist,
            canonical_album = excluded.canonical_album,
            cover_url = excluded.cover_url,
            cover_provider = excluded.cover_provider,
            cover_page = excluded.cover_page`,
        ).bind(
          id,
          raw.badCoverSha256 ? String(raw.badCoverSha256).toLowerCase() : null,
          raw.badAlbum ?? null,
          raw.badArtist ?? null,
          String(raw.trackTitle),
          normalizeText(raw.trackTitle),
          normalizeText(raw.badArtist || raw.canonicalArtist),
          raw.isrc ? String(raw.isrc).toUpperCase() : null,
          raw.audioSha256 ? String(raw.audioSha256).toLowerCase() : null,
          raw.durationMs ? Number(raw.durationMs) : null,
          String(raw.canonicalArtist),
          String(raw.canonicalAlbum),
          String(raw.coverUrl),
          String(raw.coverProvider || "catalog"),
          raw.coverPage ?? null,
          String(raw.reason || "compilation"),
          now,
        ),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
    return {
      endpoint: "/v1/artwork:write",
      hit: true,
      response: json({ ok: true, upserted: stmts.length }, 200, "no-store"),
    };
  }

  // Authenticated site asset upload (stored in R2, served at /)
  if (path === "/v1/admin/site" && method === "PUT") {
    if (!isAuthorized(request, env)) {
      return { endpoint: "/v1/admin/site", hit: false, response: json({ error: "Unauthorized" }, 401, "no-store") };
    }
    const html = await request.text();
    if (!html || !html.includes("<html")) {
      return { endpoint: "/v1/admin/site", hit: false, response: json({ error: "Invalid HTML" }, 400, "no-store") };
    }
    await env.DATA.put("site/index.html", html, {
      httpMetadata: { contentType: "text/html; charset=utf-8" },
    });
    return {
      endpoint: "/v1/admin/site",
      hit: true,
      response: json({ ok: true, bytes: html.length }, 200, "no-store"),
    };
  }

  return {
    endpoint: "/v1/404",
    hit: false,
    response: json({ error: "Not found", docs: `${origin}/llms.txt` }, 404, "no-store"),
  };
}
