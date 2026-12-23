import "server-only";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

/**
 * Login-protected reverse proxy to the Stage 2 (Python) app. Python only listens on
 * localhost, so this handler is the one way in: it verifies the signed HR session
 * cookie, then forwards the request and streams the reply back.
 */

const PREFIX = "/s2";
const UPSTREAM_HEADER_TIMEOUT_MS = 60_000;
/** Zip imports are big uploads that Stage 2 processes before it answers, so POSTs to /api/import get longer. */
const IMPORT_HEADER_TIMEOUT_MS = 10 * 60_000;

/** How long to wait for the upstream's first headers. */
export function headerTimeoutMs(method: string, pathname: string): number {
  return method === "POST" && pathname.replace(/\/+$/, "") === `${PREFIX}/api/import` ? IMPORT_HEADER_TIMEOUT_MS : UPSTREAM_HEADER_TIMEOUT_MS;
}

export const stage2Url = () => (process.env.STAGE2_URL || "http://127.0.0.1:8600").replace(/\/+$/, "");

const FORWARD_REQUEST_HEADERS = ["content-type", "accept", "user-agent", "accept-language"];
const RETURN_RESPONSE_HEADERS = ["content-type", "content-disposition", "cache-control", "etag", "last-modified", "expires", "vary"];

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

const wantsHtml = (req: Request) => (req.headers.get("accept") ?? "").includes("text/html");

function json(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function downPage(): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stage 2 isn't running · Grade HR</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#F5F6F3;color:#17212B;display:grid;min-height:100vh;place-items:center}
main{max-width:30rem;padding:2rem;background:#fff;border:1px solid #DDE0DA;border-radius:12px;margin:1rem}h1{font-size:1.4rem;margin:0 0 .5rem}p{margin:.4rem 0;color:#4A5560}
a{display:inline-block;margin-top:1rem;color:#17212B;font-weight:600}</style></head><body><main>
<h1>Stage 2 isn't running</h1><p>The Stage 2 dashboard didn't answer. Try again in a moment; if it keeps happening, ask whoever runs the server to restart it.</p>
<a href="/admin">Back to Candidates</a></main></body></html>`;
  return new Response(body, { status: 502, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

/** Rewrites an upstream Location so the browser stays under /s2. */
export function rewriteLocation(loc: string): string {
  if (loc === PREFIX || loc.startsWith(PREFIX + "/")) return loc;
  const base = stage2Url();
  if (loc === base || loc.startsWith(base + "/") || loc.startsWith(base + "?")) {
    const rest = loc.slice(base.length);
    return PREFIX + (rest.startsWith("/") ? rest : "/" + rest);
  }
  if (loc.startsWith("/") && !loc.startsWith("//")) return PREFIX + loc;
  return loc;
}

export async function proxyToStage2(request: Request): Promise<Response> {
  const session = verifySessionToken(readCookie(request.headers.get("cookie"), SESSION_COOKIE));
  if (!session) {
    if (request.method === "GET" && wantsHtml(request)) {
      return new Response(null, { status: 307, headers: { location: "/admin/login", "cache-control": "no-store" } });
    }
    return json(401, "Sign in required");
  }

  const url = new URL(request.url);
  let rest = url.pathname.slice(PREFIX.length);
  if (!rest.startsWith("/")) rest = "/" + rest;
  const target = stage2Url() + rest + url.search;

  const headers = new Headers();
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  // Never forwards the cookie, host, or a client-supplied reviewer name.
  // Header values must be plain ASCII; other names are percent-encoded.
  headers.set("x-hr-reviewer", /^[\x20-\x7e]+$/.test(session.reviewer) ? session.reviewer : encodeURIComponent(session.reviewer));

  const hasBody = request.method === "POST" && request.body !== null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), headerTimeoutMs(request.method, url.pathname));
  request.signal?.addEventListener("abort", () => ctl.abort(), { once: true });

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      ...(hasBody ? { duplex: "half" } : {}),
      redirect: "manual",
      signal: ctl.signal,
    } as RequestInit);
  } catch {
    clearTimeout(timer);
    return wantsHtml(request) ? downPage() : json(502, "Stage 2 isn't running");
  }
  clearTimeout(timer);

  const out = new Headers();
  for (const h of RETURN_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  const loc = upstream.headers.get("location");
  if (loc) out.set("location", rewriteLocation(loc));
  const noBody = request.method === "HEAD" || [101, 204, 205, 304].includes(upstream.status);
  return new Response(noBody ? null : upstream.body, { status: upstream.status, headers: out });
}
