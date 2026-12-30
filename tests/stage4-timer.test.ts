import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "s4-timer-"));
process.env.DATA_DIR = dir;
process.env.S4_AI_PROVIDER = "fake";
let engine: typeof import("@/lib/stage4/engine");
let store: typeof import("@/lib/stage4/store");
let timer: typeof import("@/lib/stage4/timer");
let STEPS: (typeof import("@/lib/stage4/script"))["STEPS"];
const MIN = 60_000;
const at = (id: string) => STEPS.findIndex((s) => s.id === id);

beforeAll(async () => {
  engine = await import("@/lib/stage4/engine");
  store = await import("@/lib/stage4/store");
  timer = await import("@/lib/stage4/timer");
  STEPS = (await import("@/lib/stage4/script")).STEPS;
});
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const move = (id: string, step: string, turnsInStep = 0) => store.saveTurn(id, null, [], { stepIndex: at(step), turnsInStep, ended: false }, step);

describe("15 minute limit", () => {
  it("starts with the greeting and cannot be ended early", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    expect(timer.remainingMs(s.id)).toBe(15 * MIN);
    pass(14 * MIN);
    expect(timer.finishIfExpired(s.id)).toMatchObject({ status: "running", remainingMs: MIN });
    expect(store.getSession(s.id)!.ended).toBe(false);
  });

  it("ends once with a goodbye, then takes no more messages", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    pass(15 * MIN);
    const r = timer.finishIfExpired(s.id);
    expect(r.status === "ended" && r.bubbles.map((b) => b.text).join(" ")).toContain("Asha");
    const n = store.listMessages(s.id).length;
    expect(timer.finishIfExpired(s.id)).toEqual({ status: "ended", bubbles: [] });
    expect(store.listMessages(s.id)).toHaveLength(n);
    expect(store.getSession(s.id)).toMatchObject({ ended: true, timedOut: true });
    await expect(engine.takeTurn(s.id, "hi")).rejects.toMatchObject({ code: "ended" });
  });

  it("takes a message that was sent just before zero, but not a late one", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    pass(15 * MIN + 5_000);
    expect((await engine.takeTurn(s.id, "hi")).bubbles.length).toBeGreaterThan(0);
    pass(15_000);
    await expect(engine.takeTurn(s.id, "hi")).rejects.toMatchObject({ code: "time_up" });
  });

  it("hands in a designed post that was not submitted yet", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    move(s.id, "make_post");
    fs.writeFileSync(path.join(dir, "d.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    store.addDraft({ id: "d1", sessionId: s.id, n: 1, prompt: "Headline: start early", html: "<b/>", pngPath: "d.png", createdAt: new Date().toISOString() });
    pass(15 * MIN);
    timer.finishIfExpired(s.id);
    const post = store.listMessages(s.id).find((m) => m.role === "candidate" && m.imagePath);
    expect(post?.text).toContain("start early");
    expect(fs.existsSync(path.join(dir, post!.imagePath!))).toBe(true);
  });

  it("gives late steps fewer replies so the later parts are reached", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    move(s.id, "ai_approach");
    expect(engine.turnLimit(store.getSession(s.id)!)).toBe(4);
    pass(6 * MIN);
    expect(engine.turnLimit(store.getSession(s.id)!)).toBe(2);
  });

  it("leaves chats from before the timer alone", async () => {
    const s = store.createSession("Old", "o@example.com");
    pass(60 * MIN);
    expect(timer.finishIfExpired(s.id)).toEqual({ status: "running", remainingMs: null });
    expect((await engine.takeTurn(s.id, "hi")).ended).toBe(false);
  });
});
