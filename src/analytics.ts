import { classifyClient } from "./normalize";

export async function recordUsage(
  db: D1Database,
  request: Request,
  endpoint: string,
  status: number,
  hit: boolean,
): Promise<void> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const { client, origin } = classifyClient(request);
    const statusGroup = `${Math.floor(status / 100)}xx`;
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO usage_daily (day, endpoint, client, origin, status_group, hit, requests, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(day, endpoint, client, origin, status_group, hit)
         DO UPDATE SET requests = requests + 1, last_seen_at = excluded.last_seen_at`,
      )
      .bind(day, endpoint, client, origin, statusGroup, hit ? 1 : 0, now)
      .run();
  } catch {
    // Analytics must never break API responses.
  }
}

export async function readStats(db: D1Database) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);

  const [catalogRow, correctionsRow, badHashRow, totalsRow, sevenRow, byEndpoint, byClient, daily] =
    await Promise.all([
      db
        .prepare(
          `SELECT
            COUNT(*) AS total_tracks,
            SUM(CASE WHEN has_map = 1 THEN 1 ELSE 0 END) AS tracks_with_maps,
            SUM(CASE WHEN cover_verified = 1 THEN 1 ELSE 0 END) AS verified_releases,
            SUM(CASE WHEN cover_url IS NOT NULL THEN 1 ELSE 0 END) AS tracks_with_covers,
            SUM(CASE WHEN isrc IS NOT NULL THEN 1 ELSE 0 END) AS tracks_with_isrc,
            SUM(CASE WHEN fingerprint IS NOT NULL THEN 1 ELSE 0 END) AS tracks_with_fingerprint,
            COUNT(DISTINCT norm_artist) AS distinct_artists,
            ROUND(AVG(bpm), 1) AS avg_bpm,
            ROUND(MIN(bpm), 1) AS min_bpm,
            ROUND(MAX(bpm), 1) AS max_bpm
           FROM tracks`,
        )
        .first<Record<string, number | null>>(),
      db
        .prepare(`SELECT COUNT(*) AS total FROM artwork_corrections`)
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT COUNT(DISTINCT bad_cover_sha256) AS total FROM artwork_corrections WHERE bad_cover_sha256 IS NOT NULL`,
        )
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT
            COALESCE(SUM(requests), 0) AS total_requests,
            COALESCE(SUM(CASE WHEN endpoint IN ('/v1/lookup','/v1/tracks/:id','/v1/artwork/check') THEN requests ELSE 0 END), 0) AS lookup_requests,
            COALESCE(SUM(CASE WHEN endpoint IN ('/v1/lookup','/v1/tracks/:id','/v1/artwork/check') AND hit = 1 THEN requests ELSE 0 END), 0) AS lookup_hits
           FROM usage_daily`,
        )
        .first<{ total_requests: number; lookup_requests: number; lookup_hits: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(requests), 0) AS requests_7d FROM usage_daily WHERE day >= ?`,
        )
        .bind(sevenDaysAgo)
        .first<{ requests_7d: number }>(),
      db
        .prepare(
          `SELECT endpoint, SUM(requests) AS requests, SUM(CASE WHEN hit = 1 THEN requests ELSE 0 END) AS hits
           FROM usage_daily WHERE day >= ?
           GROUP BY endpoint ORDER BY requests DESC LIMIT 12`,
        )
        .bind(thirtyDaysAgo)
        .all<{ endpoint: string; requests: number; hits: number }>(),
      db
        .prepare(
          `SELECT client, origin, SUM(requests) AS requests, MAX(last_seen_at) AS last_seen_at
           FROM usage_daily WHERE day >= ?
           GROUP BY client, origin ORDER BY requests DESC LIMIT 20`,
        )
        .bind(thirtyDaysAgo)
        .all<{ client: string; origin: string; requests: number; last_seen_at: number }>(),
      db
        .prepare(
          `SELECT day, SUM(requests) AS requests
           FROM usage_daily WHERE day >= ?
           GROUP BY day ORDER BY day ASC`,
        )
        .bind(thirtyDaysAgo)
        .all<{ day: string; requests: number }>(),
    ]);

  const lookupRequests = totalsRow?.lookup_requests ?? 0;
  const lookupHits = totalsRow?.lookup_hits ?? 0;

  return {
    service: "songsheet",
    catalog: {
      tracks: catalogRow?.total_tracks ?? 0,
      tracksWithMaps: catalogRow?.tracks_with_maps ?? 0,
      tracksWithCovers: catalogRow?.tracks_with_covers ?? 0,
      tracksWithIsrc: catalogRow?.tracks_with_isrc ?? 0,
      tracksWithFingerprint: catalogRow?.tracks_with_fingerprint ?? 0,
      verifiedReleases: catalogRow?.verified_releases ?? 0,
      artworkCorrections: correctionsRow?.total ?? 0,
      badCompilationCoverHashes: badHashRow?.total ?? 0,
      distinctArtists: catalogRow?.distinct_artists ?? 0,
      bpm: {
        avg: catalogRow?.avg_bpm ?? null,
        min: catalogRow?.min_bpm ?? null,
        max: catalogRow?.max_bpm ?? null,
      },
    },
    usage: {
      totalRequests: totalsRow?.total_requests ?? 0,
      last7Days: sevenRow?.requests_7d ?? 0,
      lookupHitRate: lookupRequests > 0 ? Number((lookupHits / lookupRequests).toFixed(3)) : null,
      byEndpoint: byEndpoint.results ?? [],
      byClient: (byClient.results ?? []).map((row) => ({
        client: row.client,
        origin: row.origin || null,
        requests: row.requests,
        lastSeenAt: row.last_seen_at,
      })),
      daily: daily.results ?? [],
    },
  };
}
