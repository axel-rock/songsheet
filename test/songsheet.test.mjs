import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const ESBUILD = process.env.ESBUILD_BIN || path.join(ROOT, "node_modules/.bin/esbuild");

fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
execFileSync(
  ESBUILD,
  [
    path.join(ROOT, "src/normalize.ts"),
    "--bundle",
    "--format=esm",
    "--target=es2022",
    `--outfile=${path.join(ROOT, "dist/normalize.test.mjs")}`,
  ],
  { stdio: "inherit" },
);
execFileSync(
  ESBUILD,
  [
    path.join(ROOT, "src/openapi.ts"),
    "--bundle",
    "--format=esm",
    "--target=es2022",
    `--outfile=${path.join(ROOT, "dist/openapi.test.mjs")}`,
  ],
  { stdio: "inherit" },
);

const norm = await import(path.join(ROOT, "dist/normalize.test.mjs"));
const openapi = await import(path.join(ROOT, "dist/openapi.test.mjs"));

test("normalizeText strips diacritics and punctuation cleanly", () => {
  assert.equal(norm.normalizeText("L’Impératrice — Peur des filles"), "l imperatrice peur des filles");
  assert.equal(norm.normalizeText("  Multi-interprètes  "), "multi interpretes");
});

test("isQuestionableRelease flags compilation albums and various artists", () => {
  assert.equal(norm.isQuestionableRelease("Classic Rock 100 Epic Songs", "Green Day"), true);
  assert.equal(norm.isQuestionableRelease("Feel-Good Jams", "Jackson 5"), true);
  assert.equal(norm.isQuestionableRelease("A Quiet Afternoon", "Mina Sol", "Multi-interprètes"), true);
  assert.equal(norm.isQuestionableRelease("American Idiot", "Green Day", "Green Day"), false);
});

test("findForbiddenLyricField mechanically blocks copyrighted lyric text", () => {
  assert.equal(norm.findForbiddenLyricField({ title: "ABC", map: { bpm: 94 } }), null);
  assert.equal(norm.findForbiddenLyricField({ title: "ABC", lyrics: "A B C" }), "lyrics");
  assert.equal(
    norm.findForbiddenLyricField({ map: { lyricsTiming: { lrclibId: 12, lines: [[0, 1000]] } } }),
    null,
  );
  assert.equal(
    norm.findForbiddenLyricField({ map: { lyricsTiming: { syncedLyrics: "[00:01] hi" } } }),
    "map.lyricsTiming.syncedLyrics",
  );
});

test("classifyClient honors X-Client and recognizes Orage, agents, and curl", () => {
  const mk = (headers) => new Request("https://songsheet.example/v1/lookup", { headers });
  assert.equal(norm.classifyClient(mk({ "x-client": "Orage/8.0" })).client, "Orage/8.0");
  assert.equal(norm.classifyClient(mk({ "user-agent": "Orage/8.0" })).client, "Orage/8.0");
  assert.equal(norm.classifyClient(mk({ "user-agent": "curl/8.7.1" })).client, "curl");
  assert.equal(norm.classifyClient(mk({ "user-agent": "Claude-User/1.0" })).client, "claude-agent");
});

test("llms.txt and OpenAPI spec are valid and free of em/en dashes", () => {
  const llms = openapi.renderLlmsTxt("https://songsheet.rockaxel.workers.dev");
  assert.ok(llms.includes("/v1/lookup"));
  assert.ok(llms.includes("/v1/artwork/check"));
  assert.ok(llms.includes("/v1/stats"));
  assert.equal(/[\u2013\u2014]/.test(llms), false);

  const spec = openapi.buildOpenApi("https://songsheet.rockaxel.workers.dev");
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.paths["/v1/lookup"]);
  assert.ok(spec.paths["/v1/artwork/check"]);
  assert.ok(spec.paths["/v1/tracks/{id}"]);
  assert.ok(spec.paths["/v1/stats"]);
});

test("public/index.html exists, has valid script syntax, and zero em/en dashes", () => {
  const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  assert.equal(/[\u2013\u2014]/.test(html), false);
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "expected inline script");
  const checkFile = path.join(ROOT, "dist/site.check.js");
  fs.writeFileSync(checkFile, m[1]);
  execFileSync(process.execPath, ["--check", checkFile], { stdio: "inherit" });
});
