import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "685d50e7616ca4fa1df269288ea5ad99";
const API_BASE = (process.env.CLOUDFLARE_API_BASE_URL || "https://api.cloudflare.com/client/v4").replace(
  /\/+$/,
  "",
);
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
if (!API_TOKEN) {
  console.error("Missing CLOUDFLARE_API_TOKEN (run via: keys exec --service cloudflare -- node scripts/deploy.mjs)");
  process.exit(1);
}

const ROOT = process.cwd();
const ESBUILD = process.env.ESBUILD_BIN || path.join(ROOT, "node_modules/.bin/esbuild");

fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
execFileSync(
  ESBUILD,
  [
    path.join(ROOT, "src/index.ts"),
    "--bundle",
    "--format=esm",
    "--target=es2022",
    `--outfile=${path.join(ROOT, "dist/worker.js")}`,
  ],
  { stdio: "inherit" },
);

const workerCode = fs.readFileSync(path.join(ROOT, "dist/worker.js"));

// Load local write token if present so secret stays synced
let writeToken = process.env.SONGSHEET_WRITE_TOKEN || "";
const writeEnvPath = path.join(process.env.HOME || "", ".config", "songsheet", "write.env");
if (!writeToken && fs.existsSync(writeEnvPath)) {
  const m = fs.readFileSync(writeEnvPath, "utf8").match(/^SONGSHEET_WRITE_TOKEN=(.+)$/m);
  if (m) writeToken = m[1].trim();
}

const bindings = [
  { type: "d1", name: "DB", id: "75ffa12a-6f42-4230-a7f7-ede4100323e1" },
  { type: "r2_bucket", name: "DATA", bucket_name: "songsheet-data" },
];
if (writeToken) {
  bindings.push({ type: "secret_text", name: "SONGSHEET_WRITE_TOKEN", text: writeToken });
}

const metadata = {
  main_module: "worker.mjs",
  compatibility_date: "2026-04-01",
  keep_bindings: ["secret_text"],
  bindings,
};

const form = new FormData();
form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
form.append("worker.mjs", new Blob([workerCode], { type: "application/javascript+module" }), "worker.mjs");

const uploadRes = await fetch(`${API_BASE}/accounts/${ACCOUNT_ID}/workers/scripts/songsheet`, {
  method: "PUT",
  headers: { Authorization: `Bearer ${API_TOKEN}` },
  body: form,
});
const uploadJson = await uploadRes.json();
if (!uploadRes.ok || !uploadJson.success) {
  console.error("Worker upload failed:", uploadRes.status, JSON.stringify(uploadJson, null, 2));
  process.exit(1);
}

const subRes = await fetch(`${API_BASE}/accounts/${ACCOUNT_ID}/workers/scripts/songsheet/subdomain`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${API_TOKEN}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ enabled: true }),
});
const subJson = await subRes.json();
if (!subRes.ok || !subJson.success) {
  console.error("Subdomain enable failed:", subRes.status, JSON.stringify(subJson, null, 2));
  process.exit(1);
}

const sitePath = path.join(ROOT, "public/index.html");
let siteUploaded = false;
if (writeToken && fs.existsSync(sitePath)) {
  const siteRes = await fetch("https://songsheet.rockaxel.workers.dev/v1/admin/site", {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${writeToken}`,
      "Content-Type": "text/html; charset=utf-8",
    },
    body: fs.readFileSync(sitePath),
  });
  siteUploaded = siteRes.ok;
}

console.log(
  JSON.stringify({
    deployed: true,
    url: "https://songsheet.rockaxel.workers.dev",
    bundleBytes: workerCode.byteLength,
    writeSecretConfigured: Boolean(writeToken),
    siteUploaded,
  }),
);
