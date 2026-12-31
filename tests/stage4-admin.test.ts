import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let authed = false;
vi.mock("@/lib/auth", () => ({ getSession: async () => (authed ? { reviewer: "HR", exp: Date.now() + 1000 } : null) }));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3]);
let dir: string;
let store: typeof import("@/lib/stage4/store");
let view: typeof import("@/lib/stage4/admin-view");
let studioSid: string;
let uploadSid: string;
let plainSid: string;
let imageMsgId: string;
let draftId: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "s4admin-"));
  process.env.DATA_DIR = dir;
  store = await import("@/lib/stage4/store");
  view = await import("@/lib/stage4/admin-view");
  const images = await import("@/lib/stage4/images");
  const v = { postTopic: "Topic X", financePersona: "fd_uncle" as const, objectionVariant: "B" as const };

  // Studio session: two drafts, draft 2 submitted, then finished.
  const s = store.createSession("Asha Rao", "asha@example.com", v);
  studioSid = s.id;
  store.saveTurn(s.id, null, [{ text: "Hi Asha", speaker: "assistant" }], { stepIndex: 0, turnsInStep: 0, ended: false }, "welcome");
  store.saveTurn(s.id, { text: "good thanks, you?", stepId: "welcome" }, [{ text: "Great", speaker: "assistant" }], { stepIndex: 3, turnsInStep: 0, ended: false }, "make_post");
  const rel = images.saveImage(s.id, "img1", "image/png", PNG);
  imageMsgId = "msgimg1";
  store.saveTurn(
    s.id,
    { id: imageMsgId, text: "[Studio post] Made this in the post studio (draft 2 of 2, 5 allowed). Prompts: 1) inflation post 2) bigger title", imagePath: rel, stepId: "make_post" },
    [{ text: "Nice headline", speaker: "assistant" }, { text: "Hello beta", speaker: "uncle" }],
    { stepIndex: 6, turnsInStep: 0, ended: true },
    "finance",
  );
  fs.mkdirSync(path.join(dir, "d"), { recursive: true });
  for (const n of [1, 2]) {
    fs.writeFileSync(path.join(dir, "d", `${n}.png`), PNG);
    store.addDraft({ id: `draft${n}`, sessionId: s.id, n, prompt: n === 1 ? "inflation post" : "bigger title", html: "<secret-html/>", pngPath: path.join("d", `${n}.png`), createdAt: new Date().toISOString() });
  }
  draftId = "draft2";

  const u = store.createSession("Bo Upload", "bo@example.com", v);
  uploadSid = u.id;
  store.saveTurn(u.id, { text: "here it is", imagePath: images.saveImage(u.id, "up1", "image/png", PNG), stepId: "make_post" }, [{ text: "ok", speaker: "assistant" }], { stepIndex: 4, turnsInStep: 0, ended: false }, "finance");

  plainSid = store.createSession("Cy Plain", "cy@example.com", v).id;
});
afterAll(() => {
  store.closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("list helpers", () => {
  it("lists every session with counts, post kind and status", () => {
    const rows = view.listRows();
    expect(rows).toHaveLength(3);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by["Asha Rao"]).toMatchObject({ post: "studio", finished: true, candidateMessages: 2, stepLabel: "Close", variants: "FD uncle · Set B" });
    expect(by["Bo Upload"]).toMatchObject({ post: "uploaded", finished: false, stepLabel: "Finance role-play" });
    expect(by["Cy Plain"]).toMatchObject({ post: "none", candidateMessages: 0, stepLabel: "Welcome" });
  });
  it("filters by status and searches name or email", () => {
    expect(view.listRows({ status: "finished" }).map((r) => r.name)).toEqual(["Asha Rao"]);
    expect(view.listRows({ status: "in_progress" })).toHaveLength(2);
    expect(view.listRows({ q: "BO@EXAMPLE" }).map((r) => r.name)).toEqual(["Bo Upload"]);
    expect(view.listRows({ q: "rao" })).toHaveLength(1);
    expect(view.listRows({ q: "zzz" })).toHaveLength(0);
  });
});

describe("detail helper", () => {
  it("groups by step, names speakers, and builds the post panel", () => {
    const d = view.getDetail(studioSid)!;
    expect(d.groups.map((g) => g.label)).toEqual(["Welcome", "Make the post", "Finance role-play"]);
    const finance = d.groups[2].messages;
    expect(finance.map((m) => m.speakerName)).toEqual(["Grade Capital", "Uncle (role-play)"]);
    expect(d.variants).toEqual([
      { label: "Post topic", value: "Topic X" },
      { label: "Finance persona", value: "FD uncle" },
      { label: "Objection set", value: "B" },
    ]);
    expect(d.post.kind).toBe("studio");
    expect(d.post.imageUrl).toBe(`/api/admin/stage4/${studioSid}/image/${imageMsgId}`);
    expect(d.post.submittedDraftN).toBe(2);
    expect(d.post.drafts.map((x) => [x.n, x.submitted])).toEqual([[1, false], [2, true]]);
    expect(d.facts.candidateMessages).toBe(2);
    expect(d.facts.avgReplyChars).toBe("good thanks, you?".length); // studio message excluded from the average
    expect(d.facts.perStep.find((s) => s.stepId === "make_post")).toMatchObject({ total: 2, candidate: 1 });
    expect(d.endedAt).not.toBeNull();
  });
  it("marks uploads and sessions without a post", () => {
    expect(view.getDetail(uploadSid)!.post).toMatchObject({ kind: "uploaded", submittedDraftN: null, drafts: [] });
    expect(view.getDetail(plainSid)!.post.kind).toBe("none");
    expect(view.getDetail("nope")).toBeNull();
  });
  it("shows the prompt text and screenshot next to the post, and never takes the screenshot for the post", async () => {
    const images = await import("@/lib/stage4/images");
    const s = store.createSession("Di Prompt", "di@example.com");
    const add = (id: string, text: string, imageKind: "post" | "prompt") =>
      store.saveTurn(s.id, { id, text, imagePath: images.saveImage(s.id, id, "image/png", PNG), imageKind, stepId: "make_post" }, [], { stepIndex: 3, turnsInStep: 0, ended: false }, "make_post");
    add("thepost1", "", "post");
    add("theshot1", "Make a calm green post about SIPs", "prompt");
    const post = view.getDetail(s.id)!.post;
    expect(post.kind).toBe("uploaded");
    expect(post.imageUrl).toMatch(/thepost1$/);
    expect(post.prompt).toMatchObject({ text: "Make a calm green post about SIPs" });
    expect(post.prompt!.imageUrl).toMatch(/theshot1$/);
    expect(view.transcriptText(view.getDetail(s.id)!)).toContain("[screenshot of their prompt]");
    expect(store.listSessionSummaries().find((x) => x.id === s.id)!.imageCount).toBe(1);
  });
  it("renders a plain-text transcript", () => {
    const t = view.transcriptText(view.getDetail(studioSid)!);
    expect(t).toContain("Asha Rao <asha@example.com>");
    expect(t).toContain("== Make the post ==");
    expect(t).toContain("Uncle (role-play): Hello beta");
  });
});

describe("public session API privacy", () => {
  it("no longer returns variants or other internals", async () => {
    const { GET } = await import("@/app/api/s4/sessions/[id]/route");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ id: studioSid }) });
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["ended", "messages", "name", "postId", "postStage", "remainingMs"]);
    expect(JSON.stringify(body)).not.toMatch(/variants|postTopic|financePersona|objectionVariant|Topic X/);
  });
});

describe("admin image routes", () => {
  it("reject unauthenticated requests", async () => {
    authed = false;
    const img = await import("@/app/api/admin/stage4/[id]/image/[messageId]/route");
    const dr = await import("@/app/api/admin/stage4/[id]/draft/[draftId]/route");
    expect((await img.GET(new Request("http://x"), { params: Promise.resolve({ id: studioSid, messageId: imageMsgId }) })).status).toBe(401);
    expect((await dr.GET(new Request("http://x"), { params: Promise.resolve({ id: studioSid, draftId }) })).status).toBe(401);
  });
  it("serve images when signed in, and 404 for the wrong session", async () => {
    authed = true;
    const img = await import("@/app/api/admin/stage4/[id]/image/[messageId]/route");
    const dr = await import("@/app/api/admin/stage4/[id]/draft/[draftId]/route");
    const ok = await img.GET(new Request("http://x"), { params: Promise.resolve({ id: studioSid, messageId: imageMsgId }) });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await ok.arrayBuffer()).equals(PNG)).toBe(true);
    expect((await dr.GET(new Request("http://x"), { params: Promise.resolve({ id: studioSid, draftId }) })).status).toBe(200);
    expect((await dr.GET(new Request("http://x"), { params: Promise.resolve({ id: uploadSid, draftId }) })).status).toBe(404);
    expect((await img.GET(new Request("http://x"), { params: Promise.resolve({ id: uploadSid, messageId: imageMsgId }) })).status).toBe(404);
  });
});
