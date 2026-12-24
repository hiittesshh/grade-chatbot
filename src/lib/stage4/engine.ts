import { generateReply, S4AiError, type AiReply, type BotBubble, type ChatTurn } from "./ai";
import { loadChatImage, removeImage, saveImage, type ImageMime } from "./images";
import { DEFAULT_SPEAKER } from "./speakers";
import { buildSystemPrompt, HICCUP_BUBBLE, stateNote, TOO_LONG_NOTE, type Mode } from "./prompt";
import { STEPS, type Plan } from "./script";
import { scheduleAutoScore } from "./scoring";
import { createSession, getSession, listMessages, newId, saveTurn, type Session } from "./store";

export const MAX_BUBBLE_CHARS = 220;
export const MAX_SENTENCES = 3;
export const MAX_CANDIDATE_CHARS = 1500;

export type TurnResult = { bubbles: BotBubble[]; ended: boolean; hiccup?: boolean; messageId?: string; imageUrl?: string };

export class S4Error extends Error {
  constructor(readonly code: "not_found" | "ended" | "empty" | "too_long" | "busy" | "bad_image", message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- guard

const SENTENCE_SPLIT = /(?<=[.!?\u2026])\s+/;

export function stripMarkdown(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, "$1$2")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const LIST_MARKER = /(^|\n)\s*(?:[-*\u2022]|\d+[.)])\s+\S/;
const MD_MARKER = /\*\*|__|```|^\s{0,3}#{1,6}\s/m;
const QUESTIONNAIRE = /\b(?:question|next question|q)\s*\d+\b/i;

export function sentences(s: string): string[] {
  return s.split(SENTENCE_SPLIT).map((x) => x.trim()).filter(Boolean);
}

/** True when the reply breaks the style rules (length, sentences, bubble count, markdown, lists, several questions). */
export function needsFix(bubbles: string[]): boolean {
  if (bubbles.length < 1 || bubbles.length > 2) return true;
  let questions = 0;
  for (const b of bubbles) {
    if (b.length > MAX_BUBBLE_CHARS) return true;
    if (sentences(b).length > MAX_SENTENCES) return true;
    if (LIST_MARKER.test(b) || MD_MARKER.test(b) || QUESTIONNAIRE.test(b)) return true;
    questions += (b.match(/\?/g) ?? []).length;
  }
  return questions > 1;
}

function trimTo(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  const base = (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[\s,;:\-]+$/, "");
  return /\?$/.test(s) ? `${base}?` : `${base}\u2026`;
}

/** Last-resort repair: strip markdown, then pack into at most 2 short bubbles, keeping the closing question last. */
export function forceShort(bubbles: string[]): string[] {
  const all = bubbles.flatMap((b) => sentences(stripMarkdown(b))).map((s) => trimTo(s, MAX_BUBBLE_CHARS));
  if (all.length === 0) return [];
  if (all.length === 1) return all;
  const last = all[all.length - 1];
  const head = all.slice(0, -1).filter((s) => !s.includes("?"));
  const first: string[] = [];
  for (const s of head) {
    if (first.length >= 2) break;
    if ([...first, s].join(" ").length <= MAX_BUBBLE_CHARS) first.push(s);
  }
  return first.length ? [first.join(" "), last] : [last];
}

/** Clean model output, retry the model once when it broke the rules, repair if it still does. */
export async function guard(reply: AiReply, retry: () => Promise<AiReply>): Promise<AiReply> {
  const texts = (r: AiReply) => r.bubbles.map((b) => b.text.trim()).filter(Boolean);
  const speakerAt = (r: AiReply, i: number, n: number) =>
    r.bubbles[Math.min(i === n - 1 ? r.bubbles.length - 1 : 0, r.bubbles.length - 1)]?.speaker ?? DEFAULT_SPEAKER;
  let cur = reply;
  let t = texts(cur);
  if (needsFix(t)) {
    try {
      const again = await retry();
      cur = again;
      t = texts(again);
    } catch (e) {
      if (!(e instanceof S4AiError)) throw e; // keep the first reply and repair it below
    }
  }
  t = needsFix(t) ? forceShort(t) : t.map(stripMarkdown);
  if (t.length === 0) {
    return { bubbles: [{ text: "Sorry, I lost my train of thought for a second. Could you say that again?", speaker: DEFAULT_SPEAKER }], advance: false, end: false };
  }
  return { ...cur, bubbles: t.map((text, i) => ({ text, speaker: speakerAt(cur, i, t.length) })) };
}

// ---------------------------------------------------------------- turns

const locks = ((globalThis as { __s4Locks?: Set<string> }).__s4Locks ??= new Set<string>());

const firstName = (s: Session) => s.name.trim().split(/\s+/)[0] || "there";

function history(sessionId: string): ChatTurn[] {
  return listMessages(sessionId).map((m) => ({ role: m.role, text: m.text, speaker: m.speaker, image: loadChatImage(m.imagePath) }));
}

const DEFAULT_PLAN: Plan = {
  directive: "React to what they just said in a few specific words, then ask ONE question that builds on their answer.",
  speakers: [DEFAULT_SPEAKER],
};

type Decision = {
  mode: Mode;
  /** Plan for the bubbles of this reply. */
  plan: Plan;
  /** Whether a forced move to the next step happens after this reply. */
  forced: boolean;
  /** Whether the model's advance flag may be honoured. */
  modelMayAdvance: boolean;
  turnsAfter: number;
};

/** The server decides what this reply is for. The model only writes it. */
export function decide(session: Session, hasImageNow: boolean, hasImageEver: boolean): Decision {
  const cur = STEPS[session.stepIndex];
  const next = STEPS[session.stepIndex + 1];
  const v = session.variants;
  const nextPlan = next?.opener(v);
  if (cur.needsImage) {
    if (hasImageNow) {
      return { mode: "image_arrived", plan: { directive: "", speakers: [DEFAULT_SPEAKER] }, forced: false, modelMayAdvance: false, turnsAfter: 0 };
    }
    if (!hasImageEver) {
      return { mode: "wait_image", plan: { directive: "", speakers: [DEFAULT_SPEAKER] }, forced: false, modelMayAdvance: false, turnsAfter: 0 };
    }
    const turns = session.turnsInStep + 1; // replies since the image arrived
    const forced = turns >= cur.maxCandidateTurns;
    return { mode: "after_image", plan: nextPlan!, forced, modelMayAdvance: true, turnsAfter: turns };
  }
  const turns = session.turnsInStep + 1;
  if (cur.final) {
    const last = turns >= cur.maxCandidateTurns;
    const plan = cur.turn?.(turns, v) ?? DEFAULT_PLAN;
    return { mode: "final", plan, forced: last, modelMayAdvance: false, turnsAfter: turns };
  }
  if (turns >= cur.maxCandidateTurns && nextPlan) {
    return { mode: "advance", plan: nextPlan, forced: true, modelMayAdvance: true, turnsAfter: turns };
  }
  return {
    mode: "stay",
    plan: cur.turn?.(turns, v) ?? DEFAULT_PLAN,
    forced: false,
    modelMayAdvance: cur.modelAdvance === true,
    turnsAfter: turns,
  };
}

/** The server owns who speaks each bubble; the model's speaker labels are only advisory. */
export function applySpeakers(bubbles: BotBubble[], speakers: string[]): BotBubble[] {
  return bubbles.map((b, i) => ({ text: b.text, speaker: speakers[Math.min(i, speakers.length - 1)] ?? DEFAULT_SPEAKER }));
}

async function reply(
  session: Session,
  hist: ChatTurn[],
  d: Decision | null,
  opts?: { hasImageNow?: boolean },
): Promise<AiReply> {
  void opts;
  const cur = STEPS[session.stepIndex];
  const next = STEPS[session.stepIndex + 1];
  const v = session.variants;
  const opening = d === null;
  const note = stateNote({
    firstName: firstName(session),
    step: cur,
    next,
    mode: opening ? "open" : d.mode,
    turnsInStep: opening ? 0 : d.turnsAfter,
    plan: opening ? cur.opener(v) : d.plan,
    nextPlan: next?.opener(v),
  });
  const base = { system: buildSystemPrompt(), history: hist, stateNote: note, firstName: firstName(session) };
  const first = await generateReply(base);
  return guard(first, () => generateReply({ ...base, extraNote: TOO_LONG_NOTE }));
}

/** Create a session and send the automatic welcome. */
export async function startSession(name: string, email: string, phone: string | null = null): Promise<Session> {
  const s = createSession(name, email, undefined, phone);
  const plan = STEPS[0].opener(s.variants);
  let r: AiReply;
  try {
    r = await reply(s, [], null);
  } catch (e) {
    if (!(e instanceof S4AiError)) throw e;
    r = {
      bubbles: [`Hey ${firstName(s)}! I'm the AI teammate on Grade Capital's hiring side. Grade is an Indian fintech in Gurugram that runs fully managed investment baskets.`, "Our team does the research for investors, and each one gets a real relationship manager. How's your day going?"].map((text) => ({ text, speaker: DEFAULT_SPEAKER })),
      advance: false,
      end: false,
    };
  }
  saveTurn(s.id, null, applySpeakers(r.bubbles, plan.speakers), { stepIndex: 0, turnsInStep: 0, ended: false }, STEPS[0].id);
  return getSession(s.id)!;
}

/** One candidate message in, 1-2 bot bubbles out. The server owns all state. */
export async function takeTurn(
  sessionId: string,
  rawText: string,
  image?: { bytes: Uint8Array; mime: ImageMime },
): Promise<TurnResult> {
  const text = rawText.trim();
  if (!text && !image) throw new S4Error("empty", "Message is empty");
  if (text.length > MAX_CANDIDATE_CHARS) throw new S4Error("too_long", `Message is over ${MAX_CANDIDATE_CHARS} characters`);
  const session = getSession(sessionId);
  if (!session) throw new S4Error("not_found", "No such chat");
  if (session.ended) throw new S4Error("ended", "This chat has ended");
  if (locks.has(sessionId)) throw new S4Error("busy", "Still replying to your last message");

  locks.add(sessionId);
  try {
    const hasImageEver = !!image || listMessages(sessionId).some((m) => m.imagePath);
    const d = decide(session, !!image, hasImageEver);
    const messageId = newId();
    const imagePath = image ? saveImage(sessionId, messageId, image.mime, image.bytes) : null;
    const hist: ChatTurn[] = [
      ...history(sessionId),
      { role: "candidate", text, image: image ? { mime: image.mime, data: Buffer.from(image.bytes).toString("base64") } : undefined },
    ];
    let r: AiReply;
    try {
      r = await reply(session, hist, d);
    } catch (e) {
      if (e instanceof S4AiError) {
        if (imagePath) removeImage(imagePath); // nothing was stored, so the candidate will resend
        return { bubbles: [{ text: HICCUP_BUBBLE, speaker: DEFAULT_SPEAKER }], ended: false, hiccup: true };
      }
      throw e;
    }

    const cur = STEPS[session.stepIndex];
    let stepIndex = session.stepIndex;
    let turns = d.turnsAfter;
    let ended = false;
    let botStep = cur;
    if (cur.final) {
      ended = d.forced || r.end;
    } else if (d.forced || (d.modelMayAdvance && r.advance)) {
      stepIndex += 1;
      turns = 0;
      botStep = STEPS[stepIndex];
    }
    // Speakers: the plan of whichever step the reply belongs to (entering a step uses its opener plan).
    const plan = stepIndex !== session.stepIndex ? botStep.opener(session.variants) : d.plan;
    const bubbles = applySpeakers(r.bubbles, plan.speakers);
    saveTurn(sessionId, { text, imagePath, id: messageId, stepId: cur.id }, bubbles, { stepIndex, turnsInStep: turns, ended }, botStep.id);
    if (ended) scheduleAutoScore(sessionId); // background, never throws
    return { bubbles, ended, messageId, imageUrl: imagePath ? `/api/s4/sessions/${sessionId}/images/${messageId}` : undefined };
  } finally {
    locks.delete(sessionId);
  }
}
