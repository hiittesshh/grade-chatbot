import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";

let dir: string;
let list: typeof import("@/lib/candidates-list");
let client: typeof import("@/lib/stage2-client");
let proxy: typeof import("@/lib/stage2-proxy");
let store: typeof import("@/lib/stage4/store");
let server: http.Server;
let mode: "ok" | "bad" | "garbage" | "500" | "slow" = "ok";
let lastUrl = "";

const row = (o: object) => ({ key: "k", name: "A", email: "a@x.com", rank: 1, total: 80, max: 100, eligible: true, decision: "shortlisted", summary: "s", flags: [], link: "/s2/c/k", ...o });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cands-"));
  process.env.DATA_DIR = dir;
  server = http.createServer((rq, res) => {
    lastUrl = rq.url!;
    if (mode === "slow") return; // never answers
    if (mode === "500") { res.writeHead(500); return res.end("no"); }
    res.writeHead(200, { "content-type": "application/json" });
    if (mode === "garbage") return res.end("<html>nope");
    if (mode === "bad") return res.end('{"rows":[]}');
    res.end(JSON.stringify({ candidates: [row({}), row({ key: "k2", name: "B", email: "b@x.com", rank: null, total: null, eligible: false, decision: "weird" }), "junk", null] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.STAGE2_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  store = await import("@/lib/stage4/store");
  list = await import("@/lib/candidates-list");
  client = await import("@/lib/stage2-client");
  proxy = await import("@/lib/stage2-proxy");
});

afterAll(async () => {
  store.closeStore?.();
  await new Promise((r) => server.close(r));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows keeps the db file locked */ }
});

describe("Stage 2 client: /api/candidates", () => {
  it("parses a good reply, drops junk rows and defaults odd fields", async () => {
    mode = "ok";
    const r = await client.listStage2Candidates("a b");
    expect(lastUrl).toBe("/api/candidates?q=a%20b");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates).toHaveLength(2);
    expect(r.candidates[0]).toMatchObject({ name: "A", total: 80, decision: "shortlisted", eligible: true });
    expect(r.candidates[1]).toMatchObject({ rank: null, total: null, eligible: false, decision: null });
  });
  it("reports a malformed reply without throwing", async () => {
    mode = "bad";
    expect((await client.listStage2Candidates()).ok).toBe(false);
    mode = "garbage";
    expect((await client.listStage2Candidates()).ok).toBe(false);
    mode = "500";
    const r = await client.listStage2Candidates();
    expect(r).toEqual({ ok: false, reason: "Stage 2 answered 500" });
  });
  it("times out when Stage 2 hangs", async () => {
    mode = "slow";
    const r = await client.listStage2Candidates("", 150);
    expect(r.ok).toBe(false);
  });
  it("reports Stage 2 down when nothing is listening", async () => {
    const saved = process.env.STAGE2_URL;
    process.env.STAGE2_URL = "http://127.0.0.1:1";
    const r = await client.listStage2Candidates();
    process.env.STAGE2_URL = saved;
    expect(r).toEqual({ ok: false, reason: "Stage 2 isn't reachable" });
  });
  it("parseStage2Candidates rejects a wrong shape", () => {
    expect(client.parseStage2Candidates(null)).toBeNull();
    expect(client.parseStage2Candidates({ candidates: "x" })).toBeNull();
    expect(client.parseStage2Candidates({ candidates: [] })).toEqual([]);
  });
});

describe("Stage 2 tab filters", () => {
  const rows = [
    row({ decision: "shortlisted" }),
    row({ key: "2", decision: "maybe" }),
    row({ key: "3", decision: null, eligible: false, total: null }),
    row({ key: "4", decision: "rejected" }),
  ] as import("@/lib/stage2-client").Stage2Candidate[];
  it("filters by chip", () => {
    expect(list.filterStage2(rows, "").length).toBe(4);
    expect(list.filterStage2(rows, "shortlisted").map((r) => r.key)).toEqual(["k"]);
    expect(list.filterStage2(rows, "maybe").map((r) => r.key)).toEqual(["2"]);
    expect(list.filterStage2(rows, "not_eligible").map((r) => r.key)).toEqual(["3"]);
  });
  it("ignores unknown chips", () => {
    expect(list.parseChip("bogus")).toBe("");
    expect(list.parseChip("maybe")).toBe("maybe");
  });
});

describe("Stage 4 tab rows", () => {
  const v = { postTopic: "T", financePersona: "fd_uncle" as const, objectionVariant: "A" as const };
  it("is empty with no chats", () => {
    expect(list.stage4Rows("")).toEqual({ total: 0, rows: [] });
  });
  it("lists one row per session and applies q to name and email", () => {
    store.createSession("Asha Rao", "asha@example.com", v);
    store.createSession("Vikram Shah", "vik@corp.in", v);
    const all = list.stage4Rows("");
    expect(all.total).toBe(2);
    expect(all.rows).toHaveLength(2);
    expect(all.rows[0].overall).toBeNull();
    expect(list.stage4Rows("asha").rows.map((r) => r.email)).toEqual(["asha@example.com"]);
    expect(list.stage4Rows("CORP.in").rows.map((r) => r.name)).toEqual(["Vikram Shah"]);
    const none = list.stage4Rows("zzz");
    expect(none.rows).toHaveLength(0);
    expect(none.total).toBe(2);
  });
});

describe("import timeout rule", () => {
  it("gives only POST /s2/api/import ten minutes", () => {
    expect(proxy.headerTimeoutMs("POST", "/s2/api/import")).toBe(600_000);
    expect(proxy.headerTimeoutMs("POST", "/s2/api/import/")).toBe(600_000);
    expect(proxy.headerTimeoutMs("GET", "/s2/api/import")).toBe(60_000);
    expect(proxy.headerTimeoutMs("POST", "/s2/api/import2")).toBe(60_000);
    expect(proxy.headerTimeoutMs("POST", "/s2/api/other")).toBe(60_000);
    expect(proxy.headerTimeoutMs("POST", "/s2/scoring")).toBe(60_000);
  });
});
