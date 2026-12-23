import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Stage2Result } from "@/lib/stage2-client";

let next: Stage2Result = { ok: false, reason: "down" };
vi.mock("@/lib/stage2-client", () => ({ getStage2Summary: async () => next }));

let people: typeof import("@/lib/people");
let store: typeof import("@/lib/stage4/store");
let dir: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "people-"));
  process.env.DATA_DIR = dir;
  store = await import("@/lib/stage4/store");
  people = await import("@/lib/people");
});
afterAll(async () => {
  store.closeStore();
  (await import("@/lib/stage4/score-store")).closeScoreStore();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  next = { ok: false, reason: "down" };
});

describe("getPerson", () => {
  it("does not crash when Stage 2 is down and reports it", async () => {
    const p = await people.getPerson("nobody@example.com");
    expect(p.stage2.ok).toBe(false);
    expect(p.empty).toBe(false); // unknown, not "nothing found"
    expect(p.stage4).toEqual([]);
  });

  it("is empty only when Stage 2 answered not-found and nothing else matches", async () => {
    next = { ok: true, data: { found: false, key: null, name: null, email: null, total: null, max: 100, parts: [], summary: null, flags: [], decision: null, emailed_at: null, link: null } };
    const p = await people.getPerson("nobody@example.com");
    expect(p.empty).toBe(true);
  });

  it("lists several Stage 4 sessions newest first, matching email case-insensitively", async () => {
    const a = store.createSession("Riya", "Riya.Test@Example.com");
    await new Promise((r) => setTimeout(r, 5));
    const b = store.createSession("Riya", "riya.test@example.com");
    store.createSession("Other", "other@example.com");
    const p = await people.getPerson("  RIYA.TEST@example.COM ");
    expect(p.email).toBe("riya.test@example.com");
    expect(p.stage4.map((s) => s.session.id)).toEqual([b.id, a.id]);
    expect(p.stage4[0].finished).toBe(false);
    expect(p.stage4[0].score).toBeNull();
    expect(p.empty).toBe(false);
  });

  it("passes a found Stage 2 summary through", async () => {
    next = { ok: true, data: { found: true, key: "k", name: "R", email: "r@x.com", total: 71, max: 100, parts: [{ label: "Reach", score: 10, max: 20 }], summary: "ok", flags: [], decision: "shortlisted", emailed_at: null, link: "/s2/?k=k" } };
    const p = await people.getPerson("r@x.com");
    expect(p.stage2.ok && p.stage2.data.total).toBe(71);
    expect(p.empty).toBe(false);
  });

  it("builds an encoded lower-cased link", () => {
    expect(people.personHref("A+b@X.com ")).toBe("/admin/people/a%2Bb%40x.com");
  });
});
