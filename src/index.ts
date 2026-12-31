import { recordUsage } from "./analytics";
import { handleApi } from "./api";
import { wantsJson, wantsMarkdown } from "./normalize";
import { buildOpenApi, renderLlmsTxt } from "./openapi";
import { renderSiteHtml } from "./site";
import type { Env } from "./types";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, x-client, accept",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  headers.set("x-songsheet-docs", "/llms.txt");
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/llms.txt" || path === "/.well-known/llms.txt") {
      ctx.waitUntil(recordUsage(env.DB, request, "/llms.txt", 200, true));
      return withCors(
        new Response(renderLlmsTxt(url.origin), {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=300",
          },
        }),
      );
    }

    if (path === "/openapi.json") {
      ctx.waitUntil(recordUsage(env.DB, request, "/openapi.json", 200, true));
      return withCors(
        new Response(JSON.stringify(buildOpenApi(url.origin), null, 2), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=300",
          },
        }),
      );
    }

    if (path.startsWith("/v1/")) {
      const { response, endpoint, hit } = await handleApi(request, url, env);
      if (endpoint !== "/v1/health") {
        ctx.waitUntil(recordUsage(env.DB, request, endpoint, response.status, hit));
      }
      return withCors(response);
    }

    if (path === "/" || path === "/tracks" || path.startsWith("/track/") || path === "/artwork" || path === "/api" || path === "/stats") {
      if (wantsMarkdown(request, url)) {
        ctx.waitUntil(recordUsage(env.DB, request, "/:md", 200, true));
        return withCors(
          new Response(renderLlmsTxt(url.origin), {
            headers: {
              "content-type": "text/markdown; charset=utf-8",
              "cache-control": "public, max-age=300",
            },
          }),
        );
      }
      if (wantsJson(request, url)) {
        const res = await handleApi(request, new URL("/v1/stats", url.origin), env);
        ctx.waitUntil(recordUsage(env.DB, request, "/:json", res.response.status, true));
        return withCors(res.response);
      }
      ctx.waitUntil(recordUsage(env.DB, request, "/", 200, true));
      const stored = await env.DATA.get("site/index.html");
      const html = stored ? await stored.text() : renderSiteHtml(url.origin);
      return withCors(
        new Response(html, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "public, max-age=60",
          },
        }),
      );
    }

    ctx.waitUntil(recordUsage(env.DB, request, "/404", 404, false));
    return withCors(
      new Response(JSON.stringify({ error: "Not found", docs: `${url.origin}/llms.txt` }), {
        status: 404,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
    );
  },
};
