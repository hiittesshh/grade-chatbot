import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let engine: typeof import("@/lib/stage4/engine");
let store: typeof import("@/lib/stage4/store");
let M: number[]; // maxCandidateTurns per step, read from the script so the tests follow it
let STEP: Record<string, number>; // step id -> position
let dir: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "s4-"));
  process.env.DATA_DIR = dir;
  process.env.S4_AI_PROVIDER = "fake";
  engine = await import("@/lib/stage4/engine");
  store = await import("@/lib/stage4/store");
  const STEPS = (await import("@/lib/stage4/script")).STEPS;
  M = STEPS.map((s) => s.maxCandidateTurns);
  STEP = Object.fromEntries(STEPS.map((s, i) => [s.id, i]));
});
afterAll(() => {
  store.closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

const botRows = (id: string) => store.listMessages(id).filter((m) => m.role === "bot");
const ok = (bubbles: { text: string; speaker: string }[]) => {
  const bs = bubbles.map((b) => b.text);
  expect(bs.length).toBeGreaterThanOrEqual(1);
  expect(bs.length).toBeLessThanOrEqual(2);
  for (const b of bs) {
    expect(b.length).toBeLessThanOrEqual(220);
    expect(engine.sentences(b).length).toBeLessThanOrEqual(3);
    expect(b).not.toMatch(/\*\*|^\s*[-*]\s|\n/);
  }
};

describe("stage 4 engine", () => {
  it("stores the mobile number when given, and null when not", async () => {
    const withPhone = await engine.startSession("Asha Rao", "asha@example.com", "9876543210");
    expect(store.getSession(withPhone.id)?.phone).toBe("9876543210");
    const without = await engine.startSession("Bo", "bo@example.com");
    expect(store.getSession(without.id)?.phone).toBeNull();
  });

  it("the start API accepts a 10-digit mobile and rejects a bad one", async () => {
    const { POST } = await import("@/app/api/s4/sessions/route");
    const post = (body: object) =>
      POST(new Request("http://x/api/s4/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const good = await post({ name: "Asha", email: "a@example.com", phone: "9876543210" });
    expect(good.status).toBe(201);
    const { id } = (await good.json()) as { id: string };
    expect(store.getSession(id)?.phone).toBe("9876543210");
    expect((await post({ name: "Asha", email: "a@example.com", phone: "12345" })).status).toBe(400);
    expect((await post({ name: "Asha", email: "a@example.com" })).status).toBe(201); // classic /s4 form sends no phone
  });

  it("creates the welcome automatically, one row per bubble", async () => {
    const s = await engine.startSession("Asha Rao", "asha@example.com");
    expect(s.id.length).toBeGreaterThanOrEqual(16);
    const rows = botRows(s.id);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].text).toContain("Asha");
    expect(store.listMessages(s.id).every((m) => m.role === "bot")).toBe(true);
  });

  it("fixes an over-long reply on retry", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    ok((await engine.takeTurn(s.id, "[[long]] i make reels")).bubbles);
  });

  it("repairs a reply that stays over-long after the retry", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    const r = await engine.takeTurn(s.id, "[[stubborn]] hello");
    ok(r.bubbles);
    expect(r.bubbles[r.bubbles.length - 1].text).toContain("?");
  });

  it("strips markdown and list markers", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    const r = await engine.takeTurn(s.id, "[[md]] hello");
    ok(r.bubbles);
    expect(r.bubbles.map((b) => b.text).join(" ")).toContain("Nice");
    expect(engine.stripMarkdown("**Hi** there\n- one\n2. two")).toBe("Hi there one two");
  });

  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const stepOf = (id: string) => store.getSession(id)!.stepIndex;
  async function say(id: string, n: number, text = "ok") {
    for (let i = 0; i < n; i++) await engine.takeTurn(id, text);
  }

  it("stays in small talk for the first replies, even if the model wants to move on", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, 2, "[[advance]] cool");
    expect(stepOf(s.id)).toBe(STEP.welcome);
    await say(s.id, 1, "[[advance]] cool");
    expect(stepOf(s.id)).toBe(STEP.ai_approach);
  });

  it("explains when the candidate is lost, without using up their turn, and only twice per step", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, M[STEP.welcome]);
    const before = store.getSession(s.id)!;
    const r = await engine.takeTurn(s.id, "[[confused]] did not get it");
    expect(r.bubbles.every((b) => b.speaker === "assistant")).toBe(true);
    await engine.takeTurn(s.id, "[[confused]] what?");
    expect(store.getSession(s.id)).toMatchObject({ stepIndex: before.stepIndex, turnsInStep: before.turnsInStep });
    await engine.takeTurn(s.id, "[[confused]] what?");
    expect(store.getSession(s.id)!.turnsInStep).toBe(before.turnsInStep + 1);
  });

  it("shortens two bubbles separately, keeping who is speaking and what about", () => {
    const filler = "This sentence is only here to make the whole message far too long for one chat bubble. ".repeat(4);
    const [a, b] = engine.forceShort([`The role-play is over. Next is Compliance. ${filler}`, `The line "safe returns" sounds like a promise. ${filler}Can you change that line?`]);
    expect(a).toMatch(/^The role-play is over\. Next is Compliance\./);
    expect(b).toMatch(/^The line "safe returns" sounds like a promise\./);
    expect(b).toMatch(/Can you change that line\?$/);
    expect(engine.needsFix([a, b], engine.HARD_CHARS, engine.HARD_SENTENCES)).toBe(false);
  });

  it("gives a lone bubble to the character, not to the assistant who introduces them", () => {
    const b = (text: string) => ({ text, speaker: "assistant" });
    expect(engine.applySpeakers([b("x")], ["assistant", "founder"])[0].speaker).toBe("founder");
    expect(engine.applySpeakers([b("x"), b("y")], ["assistant", "founder"]).map((x) => x.speaker)).toEqual(["assistant", "founder"]);
  });

  it("does not give the model a day or time to force into the greeting", async () => {
    const { stateNote } = await import("@/lib/stage4/prompt"), { STEPS } = await import("@/lib/stage4/script");
    const v = { postTopic: "x", financePersona: "fd_uncle", objectionVariant: "A" } as const;
    const step = STEPS[STEP.welcome];
    const note = stateNote({ firstName: "Asha", step, next: STEPS[1], mode: "stay", turnsInStep: 1, plan: step.turn!(1, v)! });
    expect(note).not.toMatch(/monday|tuesday|wednesday|thursday|friday|saturday|sunday|now in india/i);
  });

  it("forces advance at maxCandidateTurns", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    expect(stepOf(s.id)).toBe(STEP.welcome);
    await say(s.id, M[STEP.welcome]);
    expect(stepOf(s.id)).toBe(STEP.ai_approach);
    await say(s.id, M[STEP.ai_approach] - 1);
    expect(stepOf(s.id)).toBe(STEP.ai_approach);
    await say(s.id, 1);
    expect(stepOf(s.id)).toBe(STEP.ai_challenge);
    expect(store.getSession(s.id)!.turnsInStep).toBe(0);
  });

  it("honours the model's advance flag on a model-advance step", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, M[STEP.welcome]);
    await engine.takeTurn(s.id, "[[advance]] early");
    expect(stepOf(s.id)).toBe(STEP.ai_challenge);
  });

  const img = (kind?: "post" | "prompt") => ({ bytes: PNG, mime: "image/png" as const, kind });
  const toPost = async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, M[STEP.welcome] + M[STEP.ai_approach] + M[STEP.ai_challenge]);
    expect(stepOf(s.id)).toBe(STEP.make_post);
    return s;
  };
  const stage = async (id: string) => {
    const { GET } = await import("@/app/api/s4/sessions/[id]/route");
    return ((await (await GET(new Request("http://x"), { params: Promise.resolve({ id }) })).json()) as { postStage: string | null }).postStage;
  };

  it("make_post waits for the post, then the prompt text and screenshot, then moves on", async () => {
    const s = await toPost();
    expect(await stage(s.id)).toBe("image");
    await say(s.id, 5, "[[advance]] done!"); // text only: never advances, even when forced or flagged
    expect(stepOf(s.id)).toBe(STEP.make_post);
    expect(botRows(s.id).at(-1)!.text).toMatch(/upload/i);
    await engine.takeTurn(s.id, "", img("post"));
    expect(await stage(s.id)).toBe("prompt");
    expect(botRows(s.id).at(-1)!.text).toMatch(/prompt/i);
    await say(s.id, 4, "[[advance]] ok"); // chat is not the prompt
    expect(stepOf(s.id)).toBe(STEP.make_post);
    expect(await stage(s.id)).toBe("prompt");
    await engine.takeTurn(s.id, "Make a calm green post about SIPs", img("prompt"));
    expect(stepOf(s.id)).toBe(STEP.make_post); // one question about the prompt first
    expect(await stage(s.id)).toBeNull();
    await engine.takeTurn(s.id, "[[advance]] i changed the colour");
    expect(stepOf(s.id)).toBe(STEP.finance);
  });

  it("lets them replace the post before sharing the prompt, and keeps the latest one", async () => {
    const { postState } = await import("@/lib/stage4/post-step");
    const s = await toPost();
    await engine.takeTurn(s.id, "", img("post"));
    const second = await engine.takeTurn(s.id, "", img("post"));
    expect(await stage(s.id)).toBe("prompt");
    await engine.takeTurn(s.id, "Make a calm green post", img("prompt"));
    const st = postState(store.listMessages(s.id));
    expect(st.post!.id).toBe(second.messageId);
    expect(st.promptText).toBe("Make a calm green post");
  });

  it("works with the normal message box too: attach the post, paste the prompt, attach the screenshot", async () => {
    const { postState } = await import("@/lib/stage4/post-step");
    const s = await toPost();
    await engine.takeTurn(s.id, "here", img());
    await engine.takeTurn(s.id, "Create a square Instagram post about starting a SIP early, in calm green");
    expect(await stage(s.id)).toBe("prompt"); // screenshot still missing
    await engine.takeTurn(s.id, "", img());
    const st = postState(store.listMessages(s.id));
    expect(st.done).toBe(true);
    expect(st.promptText).toMatch(/^Create a square/);
    expect(st.promptShot!.imageKind).toBe("prompt");
  });

  it("asks for the text when only the screenshot came", async () => {
    const s = await toPost();
    await engine.takeTurn(s.id, "", img());
    await engine.takeTurn(s.id, "", img());
    expect(await stage(s.id)).toBe("prompt");
    await engine.takeTurn(s.id, "calm green post about SIPs");
    expect(await stage(s.id)).toBeNull();
  });

  it("takes a long prompt in the post step only", async () => {
    const long = "x".repeat(5000);
    const s = await toPost();
    await engine.takeTurn(s.id, "", img("post"));
    await engine.takeTurn(s.id, long, img("prompt"));
    expect(store.listMessages(s.id).some((m) => m.text === long)).toBe(true);
  });

  it("finance forces advance after 3 turns; objections speak in order", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, M[STEP.welcome] + M[STEP.ai_approach] + M[STEP.ai_challenge]);
    await engine.takeTurn(s.id, "", img("post"));
    await engine.takeTurn(s.id, "calm green post", img("prompt"));
    await say(s.id, 1);
    expect(stepOf(s.id)).toBe(STEP.finance);
    const persona = store.getSession(s.id)!.variants.financePersona === "fd_uncle" ? "uncle" : "rohan";
    expect(botRows(s.id).slice(-2).map((m) => m.speaker)).toEqual(["assistant", persona]);
    await say(s.id, 2);
    expect(stepOf(s.id)).toBe(STEP.finance);
    expect(botRows(s.id).at(-1)!.speaker).toBe(persona);
    await say(s.id, 1);
    expect(stepOf(s.id)).toBe(STEP.objections);
    const speakers: string[] = [];
    const mark = botRows(s.id).length;
    for (let i = 0; i < 3; i++) await engine.takeTurn(s.id, "my take");
    speakers.push(...botRows(s.id).slice(mark - 1).map((m) => m.speaker));
    // compliance (entering), then founder, follower, assistant twist
    expect(speakers[0]).toBe("compliance"); // last bubble of the entering reply
    // the assistant introduces the founder and the follower, then asks the last question itself
    expect(speakers.filter((x) => x !== "assistant")).toEqual(["compliance", "founder", "follower"]);
    expect(speakers[speakers.indexOf("founder") - 1]).toBe("assistant");
    expect(speakers[speakers.indexOf("follower") - 1]).toBe("assistant");
    expect(speakers[speakers.length - 1]).toBe("assistant");
    expect(stepOf(s.id)).toBe(STEP.objections);
    await say(s.id, 1);
    expect(stepOf(s.id)).toBe(STEP.close);
    const rows = store.listMessages(s.id);
    expect(rows.every((m) => m.stepId)).toBe(true);
  });

  it("close ends the chat and rejects further messages", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, M[STEP.welcome] + M[STEP.ai_approach] + M[STEP.ai_challenge]);
    await engine.takeTurn(s.id, "", img("post"));
    await engine.takeTurn(s.id, "calm green post", img("prompt"));
    await say(s.id, 1 + M[STEP.finance] + M[STEP.objections]);
    expect(stepOf(s.id)).toBe(STEP.close);
    expect((await engine.takeTurn(s.id, "no questions [[end]]")).ended).toBe(true);
    expect(store.getSession(s.id)!.ended).toBe(true);
    await expect(engine.takeTurn(s.id, "hello?")).rejects.toMatchObject({ code: "ended" });
  });

  it("stores variants once per session, stable across reads", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    const again = store.getSession(s.id)!.variants;
    expect(again).toEqual(s.variants);
    expect(["fd_uncle", "fno_nephew"]).toContain(s.variants.financePersona);
    expect(["A", "B"]).toContain(s.variants.objectionVariant);
    expect(s.variants.postTopic.length).toBeGreaterThan(10);
    await say(s.id, 2);
    expect(store.getSession(s.id)!.variants).toEqual(s.variants);
  });

  it("ignores a premature end flag", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await say(s.id, 1);
    expect((await engine.takeTurn(s.id, "[[end]] bye")).ended).toBe(false);
  });

  it("does not advance state when the AI fails", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    const before = store.listMessages(s.id).length;
    const r = await engine.takeTurn(s.id, "[[fail]]");
    expect(r.hiccup).toBe(true);
    expect(store.listMessages(s.id).length).toBe(before);
    expect(store.getSession(s.id)!.turnsInStep).toBe(0);
  });

  it("validates input and locks concurrent submits", async () => {
    const s = await engine.startSession("Asha", "a@example.com");
    await expect(engine.takeTurn(s.id, "   ")).rejects.toMatchObject({ code: "empty" });
    await expect(engine.takeTurn(s.id, "x".repeat(1501))).rejects.toMatchObject({ code: "too_long" });
    await expect(engine.takeTurn("nope", "hi")).rejects.toMatchObject({ code: "not_found" });
    const [a, b] = await Promise.allSettled([engine.takeTurn(s.id, "one"), engine.takeTurn(s.id, "two")]);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("rejected");
  });

  it("stores speaker and image, and reads the image back", async () => {
    const images = await import("@/lib/stage4/images");
    const s = await engine.startSession("Asha", "a@example.com");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(images.sniffImage(png)).toBe("image/png");
    expect(images.sniffImage(new Uint8Array(13))).toBeNull();
    const r = await engine.takeTurn(s.id, "", { bytes: png, mime: "image/png" });
    expect(r.imageUrl).toContain(s.id);
    const msgs = store.listMessages(s.id);
    const mine = msgs.find((m) => m.role === "candidate")!;
    expect(mine.imagePath).toMatch(/stage4-uploads/);
    expect(images.loadChatImage(mine.imagePath)?.mime).toBe("image/png");
    expect(msgs.filter((m) => m.role === "bot").every((m) => m.speaker === "assistant")).toBe(true);
  });

  it("guard unit: needsFix flags long, 3 bubbles, lists, multiple questions", () => {
    expect(engine.needsFix(["Short one. What's up?"])).toBe(false);
    expect(engine.needsFix(["a".repeat(221)])).toBe(true);
    expect(engine.needsFix(["a", "b", "c"])).toBe(true);
    expect(engine.needsFix(["- item"])).toBe(true);
    expect(engine.needsFix(["Why? And how?"])).toBe(true);
  });
});
