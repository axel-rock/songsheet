export function renderSiteHtml(origin: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Songsheet: Open Music Timing & Release Index</title>
  <link rel="alternate" type="text/plain" title="LLM / Agent Guide" href="${origin}/llms.txt" />
  <link rel="alternate" type="application/json" title="OpenAPI 3.1" href="${origin}/openapi.json" />
</head>
<body>
  <main><h1>Songsheet</h1><p>Loading catalog from ${origin}/v1/stats ...</p></main>
</body>
</html>`;
}
