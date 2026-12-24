import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3]);
const shots: { js: boolean; viewport: { width: number; height: number } | null; allowed: string[]; blocked: string[]; closed: boolean }[] = [];

// A fake browser that records how each page was locked down and runs the interception handler against sample requests.
vi.mock("puppeteer", () => {
  const launch = async () => ({
    connected: true,
    on: () => undefined,
    close: async () => undefined,
    newPage: async () => {
      const rec = { js: true, viewport: null as { width: number; height: number } | null, allowed: [] as string[], blocked: [] as string[], closed: false };
      shots.push(rec);
      let handler: ((r: unknown) => void) | undefined;
      const req = (url: string, nav: boolean) => ({
        url: () => url,
        isNavigationRequest: () => nav,
        continue: async () => void rec.allowed.push(url),
        abort: async () => void rec.blocked.push(url),
      });
      return {
        setJavaScriptEnabled: async (v: boolean) => void (rec.js = v),
        setViewport: async (v: { width: number; height: number }) => void (rec.viewport = v),
        setRequestInterception: async () => undefined,
        on: (_e: string, h: (r: unknown) => void) => void (handler = h),
        goto: async (url: string) => {
          handler?.(req(url, true));
          handler?.(req("https://evil.example/x.png", false));
          handler?.(req("file:///etc/passwd", false));
          handler?.(req("data:text/html,second", true));
        },
        screenshot: async () => PNG,
        close: async () => void (rec.closed = true),
      };
    },
  });
  return { default: { launch } };
});

let dir: string;
let studio: typeof import("@/lib/stage4/studio");
let engine: typeof import("@/lib/stage4/engine");
let store: typeof import("@/lib/stage4/store");
let STEP: Record<string, number>;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "s4studio-"));
  process.env.DATA_DIR = dir;
  process.env.S4_AI_PROVIDER = "fake";
  studio = await import("@/lib/stage4/studio");
  engine = await import("@/lib/stage4/engine");
  store = await import("@/lib/stage4/store");
  STEP = Object.fromEntries((await import("@/lib/stage4/script")).STEPS.map((s, i) => [s.id, i]));
});
afterAll(async () => {
  await studio.closeStudioBrowser();
  store.closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function sessionAt(step: string) {
  const s = await engine.startSession("Asha Rao", "asha@example.com");
  // direct state change, tests only
  store.saveTurn(s.id, null, [], { stepIndex: STEP[step], turnsInStep: 0, ended: false }, step);
  return s;
}

describe("studio sanitiser", () => {
  const clean = (h: string) => studio.sanitizeHtml(h);
  it("removes scripts, handlers and javascript urls", () => {
    const out = clean(`<div onclick="x()" onmouseover=y()>hi</div><script>alert(1)</script><scr<script>x</script>ipt>alert(2)</scr<script>ipt><a href="javascript:alert(1)">a</a>`);
    expect(out).not.toMatch(/<script|onclick|onmouseover|alert\(1\)|javascript:/i);
    expect(out).toContain("hi");
  });
  it("removes external fetches but keeps inline svg and css", () => {
    const out = clean(
      `<style>@import url(https://x.test/a.css);@font-face{font-family:F;src:url(https://x.test/f.woff)}body{background:url(http://x.test/b.png);color:#fff}.g{fill:url(#grad)}</style>` +
        `<img src="https://x.test/p.png"><img src="data:image/png;base64,AAAA"><link rel="stylesheet" href="https://x.test/s.css"><iframe src="file:///etc/passwd"></iframe>` +
        `<svg width="10"><defs><linearGradient id="grad"/></defs><rect width="10" height="10" style="fill:url(#grad)"/></svg>`,
    );
    expect(out).not.toMatch(/https?:|file:|<img|<link|<iframe|@import|@font-face|data:image/i);
    expect(out).toContain("url(#grad)");
    expect(out).toContain("<svg");
    expect(out).toContain("color:#fff");
  });
  it("extracts the html from fences and chatter", () => {
    expect(studio.extractHtml("Sure!\n```html\n<!DOCTYPE html><html><body><h1>A</h1></body></html>\n```\nEnjoy")).toBe("<!DOCTYPE html><html><body><h1>A</h1></body></html>");
    expect(studio.extractHtml("<div>frag</div>")).toContain("<body><div>frag</div></body>");
    expect(() => studio.extractHtml("no markup here")).toThrow();
  });
  it("picks size and watermark", () => {
    expect(studio.pickSize("a 4:5 post")).toEqual({ w: 1080, h: 1350 });
    expect(studio.pickSize("bigger 6%", { w: 1080, h: 1350 })).toEqual({ w: 1080, h: 1350 });
    expect(studio.pickSize("make it square", { w: 1080, h: 1350 })).toEqual({ w: 1080, h: 1080 });
    expect(studio.pickSize("hello")).toEqual({ w: 1080, h: 1080 });
    expect(studio.pickWatermark("Asha Rao", ["my handle is @asha.invests"])).toBe("@asha.invests");
    expect(studio.pickWatermark("Asha Rao", ["no handle"])).toBe("Asha Rao");
  });
});

describe("studio drafts", () => {
  it("rejects outside make_post, for empty and over-long prompts", async () => {
    const early = await engine.startSession("Asha", "a@example.com");
    await expect(studio.createDraft(early.id, "a post")).rejects.toMatchObject({ code: "wrong_step" });
    await expect(studio.submitDraft(early.id, "nope")).rejects.toMatchObject({ code: "wrong_step" });
    const s = await sessionAt("make_post");
    await expect(studio.createDraft(s.id, "   ")).rejects.toMatchObject({ code: "empty" });
    await expect(studio.createDraft(s.id, "x".repeat(601))).rejects.toMatchObject({ code: "too_long" });
    await expect(studio.createDraft("missing", "hi")).rejects.toMatchObject({ code: "not_found" });
  });

  it("rejects when the session has ended", async () => {
    const s = await sessionAt("make_post");
    store.saveTurn(s.id, null, [], { stepIndex: STEP.make_post, turnsInStep: 0, ended: true }, "make_post");
    await expect(studio.createDraft(s.id, "a post")).rejects.toMatchObject({ code: "ended" });
  });

  it("renders locked down, stores the draft and its png, and revises the previous html", async () => {
    const s = await sessionAt("make_post");
    const a = await studio.createDraft(s.id, "SIP vs FD, handle @asha.invests, 4:5");
    expect(a).toMatchObject({ n: 1, remaining: 2 }); // first image, then 2 changes
    const d1 = store.getDraft(s.id, a.draftId)!;
    expect(d1.html).toContain("@asha.invests");
    expect(d1.html).toContain("s4-size:1080x1350");
    expect(fs.readFileSync(path.join(dir, d1.pngPath)).equals(PNG)).toBe(true);
    expect(d1.pngPath.replace(/\\/g, "/")).toBe(`stage4-uploads/${s.id}/studio-1.png`);
    const b = await studio.createDraft(s.id, "make the 6% bigger");
    expect(b.n).toBe(2);
    expect(store.getDraft(s.id, b.draftId)!.html).toContain("s4-size:1080x1350"); // kept the size
    // lockdown on every render
    const last = shots.slice(-2);
    for (const r of last) {
      expect(r.js).toBe(false);
      expect(r.viewport?.width).toBe(1080);
      expect(r.closed).toBe(true);
      expect(r.allowed).toHaveLength(1);
      expect(r.allowed[0].startsWith("data:text/html")).toBe(true);
      expect(r.blocked).toEqual(expect.arrayContaining(["https://evil.example/x.png", "file:///etc/passwd"]));
    }
    expect(studio.draftPng(s.id, a.draftId)?.equals(PNG)).toBe(true);
    expect(studio.draftPng("other", a.draftId)).toBeNull();
  });

  it("caps at 3 drafts: the first image plus 2 changes", async () => {
    const s = await sessionAt("make_post");
    for (let i = 1; i <= 3; i++) expect((await studio.createDraft(s.id, `try ${i}`)).remaining).toBe(3 - i);
    await expect(studio.createDraft(s.id, "one more")).rejects.toMatchObject({ code: "cap" });
    expect(studio.studioState(s.id).remaining).toBe(0);
    expect(store.listDrafts(s.id)).toHaveLength(3);
  });
});

describe("studio submit", () => {
  it("feeds the engine like an upload and records the prompt trail", async () => {
    const s = await sessionAt("make_post");
    const a = await studio.createDraft(s.id, "SIP vs FD big numbers");
    const b = await studio.createDraft(s.id, "darker background");
    const r = await studio.submitDraft(s.id, b.draftId);
    expect(r.bubbles.length).toBeGreaterThan(0);
    expect(r.imageUrl).toContain(`/api/s4/sessions/${s.id}/images/`);
    const msgs = store.listMessages(s.id);
    const mine = msgs.filter((m) => m.role === "candidate");
    expect(mine).toHaveLength(1);
    expect(mine[0].imagePath).toBeTruthy();
    expect(fs.readFileSync(path.join(dir, mine[0].imagePath!)).equals(PNG)).toBe(true);
    expect(mine[0].text.startsWith("[Studio post]")).toBe(true);
    expect(mine[0].text).toContain("1) SIP vs FD big numbers");
    expect(mine[0].text).toContain("2) darker background");
    // same engine mode as an upload: the bot reacts to the image and the step has not advanced
    expect(store.getSession(s.id)!.stepIndex).toBe(STEP.make_post);
    expect(msgs.filter((m) => m.role === "bot").slice(-2).map((m) => m.text).join(" ")).toMatch(/nice colours/i);
    // the studio is closed once the post is in
    await expect(studio.createDraft(s.id, "again")).rejects.toMatchObject({ code: "wrong_step" });
    void a;
  });

  it("rejects unknown drafts and another session's draft", async () => {
    const s = await sessionAt("make_post");
    const other = await sessionAt("make_post");
    const d = await studio.createDraft(other.id, "x");
    await expect(studio.submitDraft(s.id, "nope")).rejects.toMatchObject({ code: "bad_draft" });
    await expect(studio.submitDraft(s.id, d.draftId)).rejects.toMatchObject({ code: "bad_draft" });
  });

  it("keeps the whole trail under the chat limit", () => {
    const mk = (n: number): import("@/lib/stage4/store").StudioDraft => ({ id: String(n), sessionId: "s", n, prompt: "p".repeat(600), html: "", pngPath: "", createdAt: "" });
    const all = [1, 2, 3, 4, 5].map(mk);
    expect(studio.studioTranscript(all[4], all).length).toBeLessThanOrEqual(engine.MAX_CANDIDATE_CHARS);
  });
});
