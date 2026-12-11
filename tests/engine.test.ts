import { beforeEach, describe, expect, it } from "vitest";
import { createCandidate, getCandidate, getMessages, resetDbForTests, updateProgress } from "@/lib/db";
import { extractMessage, openPage, recordSwitch, runTurn, toTurns, type ChatEvent } from "@/lib/interview/engine";
import { HURRY_AFTER_MS, MAX_CANDIDATE_MESSAGES, TOPICS } from "@/lib/interview/script";
import { stateNote } from "@/lib/interview/prompt";
import { fakeClient } from "@/lib/ai/fake";
import type { AiClient } from "@/lib/ai/types";
import { checkQuotes, evaluate, scorerPrompt, systemFlags } from "@/lib/evaluation/evaluate";

const details = { fullName: "Priya Sharma", email: "priya@example.com", phone: "9876543210", linkedin: "https://www.linkedin.com/in/priya-sharma", social: "https://www.instagram.com/priya.creates", experience: "3–5" as const, canJoinImmediately: true as const, consent: true as const };
const fake = fakeClient({ delayMs: 0 });

async function turn(client: AiClient, id: string, text: string | null) {
  const events: ChatEvent[] = [];
  for await (const ev of runTurn(client, id, text)) events.push(ev);
  return { text: events.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join(""), done: events.at(-1) };
}

/** A client that always says exactly `reply`, to test how the engine treats markers. */
function scripted(reply: string): AiClient {
  return { ...fake, async *streamText() { yield reply; } };
}

let id: string;
beforeEach(() => {
  resetDbForTests();
  id = createCandidate(details, { userAgent: "test" }).id;
});

describe("interview engine", () => {
  it("opens with a greeting by first name, and a retry with nothing owed does nothing", async () => {
    const open = await turn(fake, id, null);
    expect(open.text).toMatch(/^Hi Priya/);
    expect(getMessages(id)).toHaveLength(1);
    await turn(fake, id, null);
    expect(getMessages(id)).toHaveLength(1);
  });

  it("goes through every topic in order and ends the chat", async () => {
    await turn(fake, id, null);
    const seen: string[] = [];
    for (let i = 0; i < 40 && !getCandidate(id)!.endedAt; i++) {
      seen.push(TOPICS[getCandidate(id)!.topicIndex].key);
      await turn(fake, id, `answer ${i}`);
    }
    const c = getCandidate(id)!;
    expect(c.endedReason).toBe("completed");
    expect(c.status).toBe("Chat completed");
    expect([...new Set(seen)]).toEqual(TOPICS.map((t) => t.key));
  });

  it("never lets a topic run past its reply limit", async () => {
    await turn(fake, id, null);
    // The fake always asks a follow-up unless told to move on, so this tests the server's limit.
    const perTopic: Record<string, number> = {};
    while (!getCandidate(id)!.endedAt) {
      const key = TOPICS[getCandidate(id)!.topicIndex].key;
      perTopic[key] = (perTopic[key] ?? 0) + 1;
      await turn(fake, id, "ok");
    }
    for (const t of TOPICS) expect(perTopic[t.key]).toBeLessThanOrEqual(t.maxReplies);
  });

  it("hides markers from the candidate and advances on [[NEXT]]", async () => {
    await turn(fake, id, null);
    const r = await turn(scripted("Nice. Have you followed markets?\n[[NEXT]]"), id, "I do SEO");
    expect(r.text).toBe("Nice. Have you followed markets?");
    expect(getMessages(id).at(-1)!.text).not.toContain("[[");
    expect(getCandidate(id)!.topicIndex).toBe(1);
  });

  it("never shows notes written outside <message>, even when the tags arrive in pieces", async () => {
    await turn(fake, id, null);
    const leaky: AiClient = {
      ...fake,
      async *streamText() {
        for (const p of ["She mentioned SEO, so ask", " for a link.\n<mess", "age>Is there a link", " I could pass on?</mes", "sage>\nStay.", "\n[[NE", "XT]]"]) yield p;
      },
    };
    const r = await turn(leaky, id, "I do SEO");
    expect(r.text).toBe("Is there a link I could pass on?");
    expect(getMessages(id).at(-1)!.text).toBe("Is there a link I could pass on?");
    expect(getCandidate(id)!.topicIndex).toBe(1);
  });

  it("extractMessage holds back partial tags and falls back when tags are missing", () => {
    expect(extractMessage("notes <message>Hello the", false)).toBe("Hello the");
    expect(extractMessage("<message>Hello there</mes", false)).toBe("Hello there");
    expect(extractMessage("<message>Hello [", false)).toBe("Hello");
    expect(extractMessage("thinking...", false)).toBe("");
    expect(extractMessage("Plain reply\n[[NEXT]]", true)).toBe("Plain reply");
  });

  it("falls back to the script when the model sends only a marker", async () => {
    await turn(fake, id, null);
    const r = await turn(scripted("[[NEXT]]"), id, "I do SEO");
    expect(r.text).toBe(TOPICS[1].opener);
  });

  it("refuses a candidate message while a reply is owed, and after the chat ends", async () => {
    await expect(turn(fake, id, "hello?")).rejects.toThrow(); // no greeting yet
    await turn(fake, id, null);
    recordSwitch(id, "away", 5000);
    recordSwitch(id, "away", 5000);
    recordSwitch(id, "away", 5000);
    recordSwitch(id, "away", 5000);
    await expect(turn(fake, id, "still here")).rejects.toThrow(/ended/);
  });

  it("closes at the message cap", async () => {
    await turn(fake, id, null);
    let n = 0;
    while (!getCandidate(id)!.endedAt) {
      await turn(scripted("Tell me more?"), id, `msg ${n++}`); // never moves on by itself
    }
    expect(n).toBeLessThanOrEqual(MAX_CANDIDATE_MESSAGES);
  });

  it("allows at most one follow-up per topic, so a full chat stays short", async () => {
    // Finance alone gets 3: the yes/no check, the uncle message, and one short follow-up.
    for (const t of TOPICS) expect(t.maxReplies).toBeLessThanOrEqual(t.afterFirstAnswer ? 3 : 2);
    // The fake always takes its follow-up: the longest possible chat without off-topic messages.
    await turn(fake, id, null);
    let n = 0;
    while (!getCandidate(id)!.endedAt) await turn(fake, id, `answer ${n++}`);
    expect(n).toBeLessThanOrEqual(TOPICS.reduce((sum, t) => sum + t.maxReplies, 0));
    expect(getCandidate(id)!.endedReason).toBe("completed");
  });

  it("stops follow-ups once the chat runs long: every answer moves to the next topic", async () => {
    await turn(fake, id, null);
    updateProgress(id, { startedAt: new Date(Date.now() - HURRY_AFTER_MS - 1000).toISOString() });
    await turn(fake, id, "I do SEO for a skincare brand");
    expect(getCandidate(id)).toMatchObject({ topicIndex: 1, repliesInTopic: 0 });
    // The finance yes/no check still leads to the uncle question...
    await turn(fake, id, "Yes, I invest in index funds");
    expect(getCandidate(id)).toMatchObject({ topicIndex: 1, repliesInTopic: 1 });
    // ...and the answer to it moves on, with no follow-up.
    await turn(fake, id, "Uncle, prices rise faster than your FD interest");
    expect(getCandidate(id)).toMatchObject({ topicIndex: 2, repliesInTopic: 0 });
    await turn(fake, id, "I'd script it in Claude and voice it with ElevenLabs");
    expect(getCandidate(id)).toMatchObject({ topicIndex: 3, repliesInTopic: 0 });
  });

  it("runs the three set questions in order: finance, AI, objection", () => {
    expect(TOPICS.map((t) => t.key)).toEqual(["warmup", "finance", "ai", "objection", "wrapup"]);
    expect(TOPICS[1].followUps.join(" ")).toMatch(/FD is 'totally safe'/);
    expect(TOPICS[2].opener).toMatch(/30-second ad for an investing company, let's say Groww, by tonight/);
    expect(TOPICS[3].opener).toMatch(/property and gold/);
  });
});

describe("tab switches on the server", () => {
  it("logs short absences without counting, writes notices, and cancels on the 4th", async () => {
    await turn(fake, id, null);
    expect(recordSwitch(id, "away", 1500)).toMatchObject({ counted: false, count: 0, notice: null });
    for (let i = 1; i <= 3; i++) expect(recordSwitch(id, "away", 3000)).toMatchObject({ count: i, cancelled: false });
    expect(recordSwitch(id, "away", 3000)).toMatchObject({ count: 4, cancelled: true });
    const c = getCandidate(id)!;
    expect(c.status).toBe("Cancelled: tab switching");
    expect(c.endedReason).toBe("tab_switching");
    expect(getMessages(id).filter((m) => m.role === "notice")).toHaveLength(4);
  });

  it("counts a reload as one switch; the first page and repeated reports don't count", async () => {
    expect(openPage(id, "page-aaaa-1")).toBeNull(); // first open
    await turn(fake, id, null);
    expect(openPage(id, "page-aaaa-1")).toBeNull(); // same page again (e.g. React re-run)
    expect(openPage(id, "page-bbbb-2")).toMatchObject({ count: 1, counted: true });
    expect(getCandidate(id)!.switchCount).toBe(1);
  });

  it("notices aren't sent to the AI", async () => {
    await turn(fake, id, null);
    recordSwitch(id, "away", 3000);
    const turns = toTurns(getMessages(id));
    expect(turns.some((t) => t.text.includes("left this page"))).toBe(false);
  });
});

describe("evaluation", () => {
  it("stores the AI draft and flags quotes that aren't in the transcript", async () => {
    await turn(fake, id, null);
    await turn(fake, id, "I run SEO for a skincare brand");
    const c = getCandidate(id)!;
    const result = await evaluate(fake, c, getMessages(id));
    expect(result.needsReview).toEqual([]);
    const tampered = { ...result.ai, criteria: { ...result.ai.criteria, growth: { ...result.ai.criteria.growth, evidence: ["something never said"] } } };
    expect(checkQuotes(tampered, getMessages(id)).needsReview).toEqual(["growth"]);
  });
});

const aside = scripted("<message>Ha, fair enough. So, what are you working on these days?</message>\n[[ASIDE]]");
const plain = scripted("<message>Interesting. Could you say a bit more?</message>");

describe("off-topic asides", () => {
  beforeEach(async () => {
    await turn(fake, id, null);
  });

  it("two asides per topic are free; the third counts as a reply; moving on resets them", async () => {
    await turn(aside, id, "what's the capital of Australia");
    await turn(aside, id, "tell me a joke");
    let c = getCandidate(id)!;
    expect(c).toMatchObject({ repliesInTopic: 0, asidesInTopic: 2, asidesInRow: 2, asideCount: 2, candidateMessages: 2, topicIndex: 0 });
    await turn(aside, id, "did I pass?");
    c = getCandidate(id)!;
    expect(c).toMatchObject({ repliesInTopic: 1, asidesInTopic: 2, asideCount: 3, topicIndex: 0 });
    await turn(aside, id, "gibberish"); // not free any more: fills the warm-up's 2 replies, so the server moves on
    c = getCandidate(id)!;
    expect(c).toMatchObject({ topicIndex: 1, repliesInTopic: 0, asidesInTopic: 0, asideCount: 4, candidateMessages: 4 });
  });

  it("a real answer resets the in-a-row count", async () => {
    await turn(aside, id, "joke?");
    await turn(plain, id, "I run SEO for a skincare brand");
    expect(getCandidate(id)).toMatchObject({ asidesInRow: 0, asideCount: 1, repliesInTopic: 1 });
  });

  it("doesn't force a move-on while only free asides have arrived, but does on the next real answer", async () => {
    await turn(plain, id, "I run SEO"); // 1 of 2 replies used
    await turn(aside, id, "what's your salary?"); // would be the 2nd reply, but it's a free aside
    expect(getCandidate(id)).toMatchObject({ topicIndex: 0, repliesInTopic: 1, asidesInTopic: 1 });
    await turn(plain, id, "mostly content"); // real answer: reply limit still holds
    expect(getCandidate(id)!.topicIndex).toBe(1);
  });

  it("an aside label is ignored when the same turn moves on", async () => {
    await turn(scripted("<message>Nice. Have you followed markets?</message>\n[[ASIDE]]\n[[NEXT]]"), id, "I do SEO");
    expect(getCandidate(id)).toMatchObject({ topicIndex: 1, asideCount: 0 });
  });

  it("still closes at the 30-message cap when every message is an aside", async () => {
    let n = 0;
    while (!getCandidate(id)!.endedAt && n < 40) await turn(aside, id, `off topic ${n++}`);
    const c = getCandidate(id)!;
    expect(c.endedAt).not.toBeNull();
    expect(c.candidateMessages).toBeLessThanOrEqual(MAX_CANDIDATE_MESSAGES);
    expect(c.asideCount).toBe(c.candidateMessages);
  });

  it("[[STOP]] closes the chat as left_early with status Chat completed, and hides the marker", async () => {
    const r = await turn(scripted("<message>Of course, all the best, Priya!</message>\n[[STOP]]"), id, "yes, I want to end it");
    expect(r.text).toBe("Of course, all the best, Priya!");
    expect(r.done).toMatchObject({ type: "done", ended: true, endedReason: "left_early" });
    const c = getCandidate(id)!;
    expect(c).toMatchObject({ endedReason: "left_early", status: "Chat completed" });
    expect(getMessages(id).at(-1)!.text).not.toContain("[[");
  });

  it("falls back to a goodbye when the model sends only [[STOP]]", async () => {
    const r = await turn(scripted("[[STOP]]"), id, "yes, stop");
    expect(r.text).toMatch(/^Thanks so much for your time, Priya/);
    expect(getCandidate(id)!.endedReason).toBe("left_early");
  });

  it("extractMessage never shows the new markers, tagged or not, streaming or final", () => {
    for (const m of ["[[ASIDE]]", "[[STOP]]"]) {
      expect(extractMessage(`<message>Hello there</message>\n${m}`, true)).toBe("Hello there");
      expect(extractMessage(`<message>Hello there</message>\n${m}`, false)).toBe("Hello there");
      expect(extractMessage(`<message>Hello there\n${m}`, false)).toBe("Hello there");
      expect(extractMessage(`Hello there\n${m}`, true)).toBe("Hello there");
      expect(extractMessage(`<message>Hello ${m.slice(0, 4)}`, false)).toBe("Hello");
    }
  });
});

describe("interviewer note and HR flags", () => {
  const base = { firstName: "Priya", topicIndex: 1, mustMoveOn: false, mustClose: false };

  it("escalates after 2 asides in a row, not after 1, and never shows raw counts", () => {
    const one = stateNote({ ...base, lastWasAside: true, asidesInRow: 1 });
    const two = stateNote({ ...base, lastWasAside: true, asidesInRow: 2 });
    expect(one).not.toMatch(/drifted/);
    expect(two).toMatch(/drifted/);
    expect(two).not.toMatch(/\b2\b.*in a row|asidesInRow/);
  });

  it("moves on by default, with a follow-up only as the exception", () => {
    const note = stateNote(base);
    expect(note).toMatch(/^Default: move to topic 3/m);
    expect(note).toMatch(/only if/);
    expect(stateNote({ ...base, hurry: true })).toMatch(/running long/);
  });

  it("after the finance yes/no check, asks the uncle question on yes and moves on on no", () => {
    const note = stateNote({ ...base, firstAnswer: true });
    expect(note).toMatch(/If they said yes/);
    expect(note).toMatch(/If they said no/);
    expect(note).not.toMatch(/^Default:/m);
    // Other topics keep the default even on a first answer.
    expect(stateNote({ ...base, topicIndex: 2, firstAnswer: true })).toMatch(/^Default: move to topic 4/m);
  });

  it("offers the aside exception only when a free aside is available", () => {
    expect(stateNote({ ...base, mustMoveOn: true, asideCanDefer: true })).toMatch(/Exception/);
    expect(stateNote({ ...base, mustMoveOn: true, asideCanDefer: false })).not.toMatch(/Exception/);
    expect(stateNote({ ...base, asideCanDefer: true })).not.toMatch(/Exception/);
  });

  it("flags off-topic messages and an early end, and tells the scorer", () => {
    updateProgress(id, { asideCount: 3, endedReason: "left_early", endedAt: new Date().toISOString() });
    const c = getCandidate(id)!;
    const flags = systemFlags(c, [], false, null);
    expect(flags).toContain("Went off topic 3 times");
    expect(flags).toContain("Ended the chat early");
    expect(scorerPrompt(c, [])).toMatch(/chose to stop/);
    updateProgress(id, { asideCount: 1 });
    expect(systemFlags(getCandidate(id)!, [], false, null)).toContain("Went off topic 1 time");
  });
});
