import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";

vi.mock("next/headers", () => ({
  cookies: async () => ({ delete: () => undefined, set: () => undefined, get: () => undefined }),
  headers: async () => new Headers(),
}));

type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: Buffer };
let seen: Seen | null = null;
let server: http.Server;
let proxy: typeof import("@/lib/stage2-proxy");
let auth: typeof import("@/lib/auth");
let logout: typeof import("@/app/admin/logout/route");
let cookie = "";

const BASE = "http://localhost:3000";
const req = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => new Request(BASE + path, init);

beforeAll(async () => {
  server = http.createServer((rq, res) => {
    const chunks: Buffer[] = [];
    rq.on("data", (c) => chunks.push(c));
    rq.on("end", () => {
      seen = { method: rq.method!, url: rq.url!, headers: rq.headers, body: Buffer.concat(chunks) };
      const u = rq.url!;
      if (u.startsWith("/redir-rel")) { res.writeHead(303, { location: "/board" }); return res.end(); }
      if (u.startsWith("/redir-kept")) { res.writeHead(302, { location: "/s2/board" }); return res.end(); }
      if (u.startsWith("/redir-abs")) { res.writeHead(302, { location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/shortlisted?x=1` }); return res.end(); }
      if (u.startsWith("/redir-s2root")) { res.writeHead(302, { location: "/s2" }); return res.end(); }
      if (u.startsWith("/export.csv")) { res.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="x.csv"', "cache-control": "no-store" }); return res.end("a,b\n1,2\n"); }
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.STAGE2_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SESSION_SECRET = "x".repeat(40);
  process.env.ADMIN_PASSWORD = "pw";
  auth = await import("@/lib/auth");
  proxy = await import("@/lib/stage2-proxy");
  logout = await import("@/app/admin/logout/route");
  cookie = `${auth.SESSION_COOKIE}=${auth.createSessionToken("Asha Rao")}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("auth", () => {
  it("redirects an HTML page GET with no cookie to login", async () => {
    const r = await proxy.proxyToStage2(req("/s2/board", { headers: { accept: "text/html" } }));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("/admin/login");
  });
  it("gives a JSON POST with no cookie a 401", async () => {
    const r = await proxy.proxyToStage2(req("/s2/api/x", { method: "POST", body: "{}", headers: { accept: "application/json" } }));
    expect(r.status).toBe(401);
  });
  it("rejects a tampered cookie", async () => {
    const bad = cookie.slice(0, -2) + (cookie.endsWith("aa") ? "bb" : "aa");
    const r = await proxy.proxyToStage2(req("/s2/", { headers: { cookie: bad, accept: "text/html" } }));
    expect(r.status).toBe(307);
    const r2 = await proxy.proxyToStage2(req("/s2/api", { method: "POST", body: "x", headers: { cookie: bad } }));
    expect(r2.status).toBe(401);
  });
});

describe("forwarding", () => {
  it("sends method, stripped path, query and body; reviewer header set; cookie dropped", async () => {
    const r = await proxy.proxyToStage2(
      req("/s2/api/note?id=5&q=a%20b", { method: "POST", body: '{"n":1}', headers: { cookie, "content-type": "application/json", "x-hr-reviewer": "Mallory" } }),
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(seen!.method).toBe("POST");
    expect(seen!.url).toBe("/api/note?id=5&q=a%20b");
    expect(seen!.body.toString()).toBe('{"n":1}');
    expect(seen!.headers["x-hr-reviewer"]).toBe("Asha Rao");
    expect(seen!.headers.cookie).toBeUndefined();
    expect(seen!.headers["content-type"]).toBe("application/json");
  });
  it("maps /s2 and /s2/ to upstream /", async () => {
    await proxy.proxyToStage2(req("/s2", { headers: { cookie } }));
    expect(seen!.url).toBe("/");
    await proxy.proxyToStage2(req("/s2/?a=1", { headers: { cookie } }));
    expect(seen!.url).toBe("/?a=1");
  });
  it("delivers a multipart upload byte-identical", async () => {
    const bytes = Buffer.alloc(300_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + 13) % 256;
    const fd = new FormData();
    fd.set("file", new Blob([bytes], { type: "application/octet-stream" }), "r.bin");
    fd.set("name", "x");
    const probe = new Request(BASE, { method: "POST", body: fd });
    const ct = probe.headers.get("content-type")!;
    const raw = Buffer.from(await probe.arrayBuffer());
    const r = await proxy.proxyToStage2(req("/s2/upload", { method: "POST", body: raw, headers: { cookie, "content-type": ct } }));
    expect(r.status).toBe(200);
    expect(seen!.body.equals(raw)).toBe(true);
    expect(seen!.body.includes(bytes)).toBe(true);
  });
  it("keeps CSV content-disposition and cache headers", async () => {
    const r = await proxy.proxyToStage2(req("/s2/export.csv", { headers: { cookie } }));
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="x.csv"');
    expect(r.headers.get("content-type")).toBe("text/csv");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.text()).toBe("a,b\n1,2\n");
  });
});

describe("Location rewrite (never followed)", () => {
  const go = (p: string) => proxy.proxyToStage2(req(p, { headers: { cookie } }));
  it("prefixes root-relative", async () => { const r = await go("/s2/redir-rel"); expect(r.status).toBe(303); expect(r.headers.get("location")).toBe("/s2/board"); });
  it("keeps /s2/ locations", async () => { expect((await go("/s2/redir-kept")).headers.get("location")).toBe("/s2/board"); });
  it("maps absolute STAGE2_URL", async () => { expect((await go("/s2/redir-abs")).headers.get("location")).toBe("/s2/shortlisted?x=1"); });
  it("keeps bare /s2", async () => { expect((await go("/s2/redir-s2root")).headers.get("location")).toBe("/s2"); });
});

describe("upstream down", () => {
  it("returns an HTML 502 for pages and JSON for the rest", async () => {
    const saved = process.env.STAGE2_URL;
    process.env.STAGE2_URL = "http://127.0.0.1:1";
    try {
      const h = await proxy.proxyToStage2(req("/s2/", { headers: { cookie, accept: "text/html" } }));
      expect(h.status).toBe(502);
      expect(await h.text()).toContain("Stage 2 isn't running");
      const j = await proxy.proxyToStage2(req("/s2/api", { headers: { cookie, accept: "application/json" } }));
      expect(j.status).toBe(502);
      expect(await j.json()).toHaveProperty("error");
    } finally {
      process.env.STAGE2_URL = saved;
    }
  });
});

describe("POST /admin/logout", () => {
  it("rejects cross-origin and missing origin", async () => {
    const x = await logout.POST(req("/admin/logout", { method: "POST", headers: { host: "localhost:3000", origin: "https://evil.example" } }));
    expect(x.status).toBe(403);
    const y = await logout.POST(req("/admin/logout", { method: "POST" }));
    expect(y.status).toBe(403);
  });
  it("accepts same-origin (Origin or Referer) and redirects to login", async () => {
    const a = await logout.POST(req("/admin/logout", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000" } }));
    expect(a.status).toBe(303);
    expect(a.headers.get("location")).toBe("/admin/login");
    const b = await logout.POST(req("/admin/logout", { method: "POST", headers: { host: "localhost:3000", referer: "http://localhost:3000/s2/" } }));
    expect(b.status).toBe(303);
  });
});
