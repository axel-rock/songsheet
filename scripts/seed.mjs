import fs from "node:fs";
import path from "node:path";

const BASE_URL = (process.env.SONGSHEET_URL || "https://songsheet.rockaxel.workers.dev").replace(
  /\/+$/,
  "",
);
let writeToken = process.env.SONGSHEET_WRITE_TOKEN || "";
const writeEnvPath = path.join(process.env.HOME || "", ".config", "songsheet", "write.env");
if (!writeToken && fs.existsSync(writeEnvPath)) {
  const m = fs.readFileSync(writeEnvPath, "utf8").match(/^SONGSHEET_WRITE_TOKEN=(.+)$/m);
  if (m) writeToken = m[1].trim();
}
if (!writeToken) {
  console.error("Missing SONGSHEET_WRITE_TOKEN");
  process.exit(1);
}

const SEED_DIR = path.join(process.cwd(), ".seed");
const tracks = JSON.parse(fs.readFileSync(path.join(SEED_DIR, "tracks.json"), "utf8"));
const corrections = JSON.parse(fs.readFileSync(path.join(SEED_DIR, "corrections.json"), "utf8"));

const headers = {
  Authorization: `Bearer ${writeToken}`,
  "Content-Type": "application/json",
  "X-Client": "songsheet-seeder/1.0",
};

// 1. Seed artwork corrections in one batch
console.log(`Seeding ${corrections.length} verified artwork corrections...`);
const corrRes = await fetch(`${BASE_URL}/v1/artwork/corrections`, {
  method: "POST",
  headers,
  body: JSON.stringify({ corrections }),
});
const corrJson = await corrRes.json();
if (!corrRes.ok) {
  console.error("Corrections seed failed:", corrRes.status, corrJson);
  process.exit(1);
}
console.log("Corrections seeded:", corrJson);

// 2. Seed tracks + full R2 maps in parallel batches of 20 (concurrency 4)
const BATCH_SIZE = 20;
const CONCURRENCY = 4;
const batches = [];
for (let i = 0; i < tracks.length; i += BATCH_SIZE) {
  batches.push(tracks.slice(i, i + BATCH_SIZE));
}

let completed = 0;
let upserted = 0;
let cursor = 0;

async function worker() {
  while (cursor < batches.length) {
    const idx = cursor++;
    const batch = batches[idx].map((t) => {
      const mapPath = path.join(SEED_DIR, "maps", `${t.id}.json`);
      const map = fs.existsSync(mapPath) ? JSON.parse(fs.readFileSync(mapPath, "utf8")) : null;
      return { ...t, map };
    });
    let attempt = 0;
    while (attempt < 3) {
      attempt++;
      const res = await fetch(`${BASE_URL}/v1/tracks`, {
        method: "POST",
        headers,
        body: JSON.stringify({ tracks: batch }),
      });
      if (res.ok) {
        const data = await res.json();
        upserted += data.upserted || 0;
        completed++;
        if (completed % 15 === 0 || completed === batches.length) {
          console.log(`Seeded batch ${completed}/${batches.length} (${upserted} tracks)`);
        }
        break;
      }
      const txt = await res.text();
      if (attempt >= 3) {
        console.error(`Batch ${idx} failed:`, res.status, txt);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
console.log(JSON.stringify({ ok: true, upserted, corrections: corrJson.upserted }));
