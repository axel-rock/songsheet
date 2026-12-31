export function normalizeText(value?: string | null): string {
  return (value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function isVariousArtist(artist?: string | null): boolean {
  return /^(various artists|artistes varies|artistes variés|multi[ -]interpretes|multi[ -]interprètes|various|va)$/i.test(
    (artist ?? "").trim(),
  );
}

export function isQuestionableRelease(
  album?: string | null,
  artist?: string | null,
  albumArtist?: string | null,
): boolean {
  if (isVariousArtist(artist) || isVariousArtist(albumArtist)) return true;
  const a = album ?? "";
  return /\b(compilations?|greatest hits|best of|anthology|various artists|artistes variés|top \d+|hits? (?:of|from|\d+)|\d+ (?:epic |greatest |from the )?(?:hits|songs|bangers)|(?:rock|pop|dance|summer|party|classic rock|modern rock|pop punk|halloween|feel[- ]good) (?:hits|jams|cuts|anthems|bangers|classics|collection|playlist)|now that'?s what i call)\b/i.test(
    a,
  );
}

const FORBIDDEN_LYRIC_KEYS = new Set([
  "lyrics",
  "lyric",
  "syncedlyrics",
  "plainlyrics",
  "lyricstext",
  "text",
  "wordstext",
  "linestext",
  "subtitles",
]);

export function findForbiddenLyricField(value: unknown, path = ""): string | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 200); i++) {
      const hit = findForbiddenLyricField(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const clean = k.toLowerCase().replace(/[^a-z]/g, "");
    if (FORBIDDEN_LYRIC_KEYS.has(clean)) {
      return path ? `${path}.${k}` : k;
    }
    if (v && typeof v === "object") {
      const hit = findForbiddenLyricField(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

export function classifyClient(request: Request): { client: string; origin: string } {
  const explicit = request.headers.get("x-client")?.trim();
  const ua = request.headers.get("user-agent")?.trim() ?? "";

  let client = "unknown";
  if (explicit) {
    client = explicit.replace(/[^a-zA-Z0-9._:/ -]/g, "").slice(0, 48) || "unknown";
  } else if (/^Orage\//i.test(ua)) {
    client = ua.split(/\s+/)[0].slice(0, 48);
  } else if (/Claude|Anthropic/i.test(ua)) {
    client = "claude-agent";
  } else if (/OpenAI|ChatGPT|GPTBot/i.test(ua)) {
    client = "openai-agent";
  } else if (/Gemini|Google-Extended/i.test(ua)) {
    client = "gemini-agent";
  } else if (/curl\//i.test(ua)) {
    client = "curl";
  } else if (/python|httpx|aiohttp|urllib/i.test(ua)) {
    client = "python";
  } else if (/node|undici|bun|deno/i.test(ua)) {
    client = "js-runtime";
  } else if (/bot|crawler|spider|slurp/i.test(ua)) {
    client = "crawler";
  } else if (/Mozilla\//i.test(ua)) {
    if (/Edg\//i.test(ua)) client = "browser:edge";
    else if (/Chrome\//i.test(ua)) client = "browser:chrome";
    else if (/Firefox\//i.test(ua)) client = "browser:firefox";
    else if (/Safari\//i.test(ua)) client = "browser:safari";
    else client = "browser";
  } else if (ua) {
    client = ua.split(/\s+/)[0].replace(/[^a-zA-Z0-9._:/-]/g, "").slice(0, 48) || "unknown";
  }

  let origin = "";
  const ref = request.headers.get("origin") || request.headers.get("referer") || "";
  if (ref) {
    try {
      origin = new URL(ref).hostname.slice(0, 64);
    } catch {
      origin = "";
    }
  }
  return { client, origin };
}

export function wantsMarkdown(request: Request, url: URL): boolean {
  const fmt = url.searchParams.get("format")?.toLowerCase();
  if (fmt === "md" || fmt === "markdown") return true;
  if (fmt === "json" || fmt === "html") return false;
  const accept = request.headers.get("accept") ?? "";
  return /\btext\/markdown\b/i.test(accept);
}

export function wantsJson(request: Request, url: URL): boolean {
  const fmt = url.searchParams.get("format")?.toLowerCase();
  if (fmt === "json") return true;
  const accept = request.headers.get("accept") ?? "";
  return /\bapplication\/json\b/i.test(accept) && !/\btext\/html\b/i.test(accept);
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function formatKey(tonic?: string | null, mode?: string | null): string | null {
  if (!tonic) return null;
  const prettyTonic = tonic
    .replace(/Flat$/i, "b")
    .replace(/Sharp$/i, "#")
    .replace(/^[a-g]/, (c) => c.toUpperCase());
  return mode ? `${prettyTonic} ${mode}` : prettyTonic;
}
