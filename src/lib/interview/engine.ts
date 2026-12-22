import "server-only";
import type { AiClient, ChatTurn } from "../ai/types";
import {
  addMessage,
  addSwitchEvent,
  getCandidate,
  getMessages,
  registerPage,
  saveScreenshot,
  setStatus,
  updateProgress,
  type Candidate,
  type EndedReason,
  type Message,
} from "../db";
import { applySwitch, type SwitchKind } from "../tab-rule";
import { asksForLink, asksForScreenshot, type ScreenshotKind } from "../validation";
import { INTERVIEWER_SYSTEM, OPENED_MESSAGE, stateNote } from "./prompt";
import {
  ASIDE_MARKER,
  END_MARKER,
  FREE_ASIDES_PER_TOPIC,
  HURRY_AFTER_MS,
  LAST_TOPIC_INDEX,
  MAX_CANDIDATE_MESSAGES,
  NEXT_MARKER,
  STOP_MARKER,
  TOPICS,
} from "./script";

export type ChatEvent =
  | { type: "delta"; text: string }
  | { type: "done"; ended: boolean; endedReason: EndedReason | null; topicIndex?: number; linksOpen?: boolean; screenshotOpen?: boolean }
  | { type: "error"; message: string };

/** One reply at a time per chat (this app runs as a single server process). */
const busy = new Set<string>();

export class ChatClosedError extends Error {}
export class ChatBusyError extends Error {}

function firstName(c: Candidate): string {
  return c.fullName.trim().split(/\s+/)[0] ?? c.fullName;
}

/** Added to a candidate's message that carries a screenshot, as the AI sees it. */
export const SCREENSHOT_NOTE =
  "[The candidate attached a screenshot. You can't see images: don't describe or comment on what's in it. Thank them briefly; the hiring team will look at it.]";

/** A screenshot sent with the candidate's message, already checked to be a real image. */
export type ScreenshotUpload = { bytes: Uint8Array; ext: ScreenshotKind };

/** The conversation as the AI sees it: a fixed opener, then assistant and candidate turns. Notices are left out. */
export function toTurns(messages: Message[]): ChatTurn[] {
  const turns: ChatTurn[] = [{ role: "user", text: OPENED_MESSAGE }];
  for (const m of messages) {
    if (m.role === "notice") continue;
    const role = m.role === "candidate" ? "user" : "assistant";
    // The interviewer can't see images: it only learns that one arrived.
    const text = m.image ? `${m.text}\n${SCREENSHOT_NOTE}` : m.text;
    const last = turns[turns.length - 1];
    if (last.role === role) last.text += `\n\n${text}`;
    else turns.push({ role, text });
  }
  return turns;
}

const OPEN_TAG = "<message>";
const CLOSE_TAG = "</message>";

/**
 * The part of the model's output the candidate may see: only what's inside <message>…</message>,
 * never markers, notes or reasoning outside the tags. While streaming (final = false), anything
 * that might be the start of a closing tag or marker is held back. If the model skipped the tags
 * entirely, the final text falls back to everything before the first marker.
 */
export function extractMessage(raw: string, final: boolean): string {
  const open = raw.indexOf(OPEN_TAG);
  let body: string;
  if (open >= 0) body = raw.slice(open + OPEN_TAG.length);
  else if (final) body = raw.replace(/<\/?message>/g, "");
  else return "";
  const cuts = [body.indexOf(CLOSE_TAG), body.indexOf("[[")].filter((i) => i >= 0);
  if (cuts.length) body = body.slice(0, Math.min(...cuts));
  else if (!final) {
    const lt = body.lastIndexOf("<");
    if (lt >= 0 && !body.slice(lt).includes(">")) body = body.slice(0, lt);
    if (body.endsWith("[")) body = body.slice(0, -1);
  }
  return final ? body.trim() : body.replace(/^\s+/, "").replace(/\s+$/, "");
}

function endChat(c: Candidate, reason: EndedReason) {
  updateProgress(c.id, { endedAt: new Date().toISOString(), endedReason: reason });
  setStatus(c.id, reason === "tab_switching" ? "Cancelled: tab switching" : "Chat completed", "System");
}

/**
 * Runs one interviewer turn and streams it.
 * - text = the candidate's message, or null to open the chat (or retry after a failed reply).
 */
export async function* runTurn(
  client: AiClient,
  candidateId: string,
  text: string | null,
  signal?: AbortSignal,
  screenshot?: ScreenshotUpload,
): AsyncGenerator<ChatEvent> {
  if (busy.has(candidateId)) throw new ChatBusyError();
  busy.add(candidateId);
  try {
    let c = getCandidate(candidateId);
    if (!c) throw new ChatClosedError("Chat not found");
    if (c.endedAt) throw new ChatClosedError("This chat has ended");

    let messages = getMessages(candidateId);
    const spoken = messages.filter((m) => m.role !== "notice");
    const last = spoken[spoken.length - 1];

    if (text !== null) {
      if (!last || last.role !== "assistant") throw new ChatBusyError(); // must wait for the interviewer
      // Saved only now, once we know the message is accepted.
      const image = screenshot ? saveScreenshot(candidateId, screenshot.bytes, screenshot.ext) : "";
      addMessage(candidateId, "candidate", text, TOPICS[c.topicIndex].key, image);
      // Only the 30-message cap counts at once. The topic's reply count waits until the reply, because
      // only then do we know whether this message was a free aside.
      updateProgress(candidateId, { candidateMessages: c.candidateMessages + 1 });
    } else if (last?.role === "assistant") {
      yield { type: "done", ended: false, endedReason: null, topicIndex: c.topicIndex, linksOpen: linksOpen(c, messages), screenshotOpen: screenshotOpen(c, messages) }; // nothing owed
      return;
    }
    if (!c.startedAt) updateProgress(candidateId, { startedAt: new Date().toISOString(), aiProvider: client.name });

    c = getCandidate(candidateId)!;
    messages = getMessages(candidateId);
    const topic = TOPICS[c.topicIndex];
    const isLast = c.topicIndex === LAST_TOPIC_INDEX;
    const atCap = c.candidateMessages >= MAX_CANDIDATE_MESSAGES;
    // If this message counts as a reply (it does, unless it turns out to be a free aside), is the topic full?
    // On a retry (text === null) the candidate's message is already in the history and still uncounted, so the same holds.
    // The opening greeting answers nobody, so it counts toward nothing.
    const answering = text !== null || last?.role === "candidate";
    // Running long: every answer ends its topic, so no more follow-ups.
    const hurry = Boolean(c.startedAt) && Date.now() - Date.parse(c.startedAt!) >= HURRY_AFTER_MS;
    // A topic that opens with a yes/no check still gets its real question when running long.
    const firstAnswer = answering && c.repliesInTopic === 0;
    const topicFull = answering && (c.repliesInTopic + 1 >= topic.maxReplies || (hurry && !(firstAnswer && topic.afterFirstAnswer)));
    const asideStillFree = c.asidesInTopic < FREE_ASIDES_PER_TOPIC;
    const mustClose = atCap || (isLast && topicFull);
    const mustMoveOn = !mustClose && topicFull;

    const note = stateNote({
      firstName: firstName(c),
      topicIndex: c.topicIndex,
      mustMoveOn,
      mustClose,
      // The chat cap is absolute; the topic limit gives way to a free aside.
      asideCanDefer: asideStillFree && !atCap,
      lastWasAside: c.asidesInRow >= 1,
      asidesInRow: c.asidesInRow,
      hurry,
      firstAnswer,
    });

    // Stream only the message itself: notes, markers and anything outside <message> never reach the candidate.
    let raw = "";
    let sent = "";
    for await (const piece of client.streamText({ system: INTERVIEWER_SYSTEM, turns: toTurns(messages), note, effort: "medium", maxTokens: 2048 }, signal)) {
      raw += piece;
      const visible = extractMessage(raw, false);
      if (visible.length > sent.length && visible.startsWith(sent)) {
        yield { type: "delta", text: visible.slice(sent.length) };
        sent = visible;
      }
    }

    const hasNext = raw.includes(NEXT_MARKER);
    const hasEnd = raw.includes(END_MARKER);
    const hasStop = raw.includes(STOP_MARKER);
    // A move-on, close or stop in the same turn outranks an aside label: the message already did that.
    const isAside = raw.includes(ASIDE_MARKER) && !hasNext && !hasEnd && !hasStop;
    const freeAside = isAside && asideStillFree && !atCap;
    let reply = extractMessage(raw, true);
    // Untagged output was held back while streaming; send what's left now.
    if (reply.length > sent.length && reply.startsWith(sent)) yield { type: "delta", text: reply.slice(sent.length) };

    // A free aside never forces a topic change or a topic-limit close. Only the chat cap and an explicit STOP end things regardless.
    const closing = hasStop || atCap || (isLast && ((topicFull && !freeAside) || hasEnd || hasNext));
    const advancing = !closing && (hasNext || (mustMoveOn && !freeAside) || (hasEnd && !isLast));
    const nextIndex = advancing && !isLast ? c.topicIndex + 1 : c.topicIndex;

    if (!reply) {
      // The model only sent a marker or notes: fall back to the script so the chat never stalls.
      reply = closing
        ? `Thanks so much for your time, ${firstName(c)}. Our team will read this and get in touch by email. All the best!`
        : advancing
          ? TOPICS[nextIndex].opener
          : "Got it! What's one example?";
      yield { type: "delta", text: reply };
    }

    addMessage(candidateId, "assistant", reply, TOPICS[nextIndex].key);

    if (closing) {
      if (isAside) updateProgress(candidateId, { asideCount: c.asideCount + 1 });
      const reason: EndedReason = hasStop ? "left_early" : atCap && !isLast ? "message_limit" : "completed";
      endChat(c, reason);
      yield { type: "done", ended: true, endedReason: reason, topicIndex: nextIndex };
      return;
    }
    const asideFields = isAside
      ? { asidesInRow: c.asidesInRow + 1, asideCount: c.asideCount + 1 }
      : { asidesInRow: 0 };
    if (!answering) {
      if (advancing) updateProgress(candidateId, { topicIndex: nextIndex, repliesInTopic: 0, asidesInTopic: 0 });
    } else if (advancing) {
      updateProgress(candidateId, { ...asideFields, topicIndex: nextIndex, repliesInTopic: 0, asidesInTopic: 0 });
    } else if (freeAside) {
      updateProgress(candidateId, { ...asideFields, asidesInTopic: c.asidesInTopic + 1 });
    } else {
      updateProgress(candidateId, { ...asideFields, repliesInTopic: c.repliesInTopic + 1 });
    }
    const after = getCandidate(candidateId)!;
    yield { type: "done", ended: false, endedReason: null, topicIndex: nextIndex, linksOpen: linksOpen(after), screenshotOpen: screenshotOpen(after) };
  } finally {
    busy.delete(candidateId);
  }
}

/** The interviewer's message the candidate is answering now, or null if it's the candidate's turn to wait. */
function openQuestion(messages: Message[]): string | null {
  const lastSpoken = messages.filter((m) => m.role !== "notice").at(-1);
  return lastSpoken?.role === "assistant" ? lastSpoken.text : null;
}

/**
 * True while the open question asks for links, proof of work or a screenshot: the wrap-up, or any interviewer
 * message asking for one. Then tab switches don't count and links can be pasted, so candidates can fetch them.
 */
export function linksOpen(c: Candidate, messages = getMessages(c.id)): boolean {
  if (c.endedAt) return false;
  if (TOPICS[c.topicIndex]?.key === "wrapup") return true;
  const q = openQuestion(messages);
  return q !== null && (asksForLink(q) || asksForScreenshot(q));
}

/** True while the open question asks for a screenshot: the chat then offers an image upload. */
export function screenshotOpen(c: Candidate, messages = getMessages(c.id)): boolean {
  if (c.endedAt) return false;
  const q = openQuestion(messages);
  return q !== null && asksForScreenshot(q);
}

export type SwitchResult = { count: number; counted: boolean };

/**
 * Records a tab switch for HR. The candidate is never shown a count or a warning,
 * and a switch never ends the chat.
 */
export function recordSwitch(candidateId: string, kind: SwitchKind, ms: number | null): SwitchResult | null {
  const c = getCandidate(candidateId);
  if (!c || c.endedAt || !c.startedAt) return null;
  const v = applySwitch(c.switchCount, kind, ms, undefined, linksOpen(c));
  addSwitchEvent(candidateId, v.event);
  if (v.event.counted) updateProgress(candidateId, { switchCount: v.count });
  return { count: v.count, counted: v.event.counted };
}

/** Called when a chat page loads. A new page after the first one means they closed or reloaded: one switch. */
export function openPage(candidateId: string, pageId: string): SwitchResult | null {
  const { isNew, isFirst } = registerPage(candidateId, pageId);
  if (!isNew || isFirst) return null;
  return recordSwitch(candidateId, "reopen", null);
}

export function recordPaste(candidateId: string) {
  const c = getCandidate(candidateId);
  if (c && !c.endedAt) updateProgress(candidateId, { pasteAttempts: c.pasteAttempts + 1 });
}
