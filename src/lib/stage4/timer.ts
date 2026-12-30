import { chatLocks, firstName } from "./engine";
import { saveImage } from "./images";
import { scheduleAutoScore } from "./scoring";
import { STEPS } from "./script";
import { DEFAULT_SPEAKER } from "./speakers";
import { draftPng, studioTranscript } from "./studio";
import { getSession, listDrafts, listMessages, newId, saveTurn } from "./store";
import { GRACE_MS, TIME_LIMIT_MIN, TIME_LIMIT_MS } from "./time-limit";

export type FinishResult =
  | { status: "ended"; bubbles: { text: string; speaker: string }[] }
  | { status: "running"; remainingMs: number | null }
  | { status: "busy" }
  | { status: "not_found" };

/** Milliseconds left, 0 when time is up, null when this chat has no timer (or is over). */
export function remainingMs(id: string): number | null {
  const s = getSession(id);
  return !s || s.ended || s.deadlineAt === null ? null : Math.max(0, s.deadlineAt - Date.now());
}

/** Ends a chat whose time is up with a fixed goodbye (no AI call). Safe to call any time and more than once. */
export function finishIfExpired(id: string): FinishResult {
  const s = getSession(id);
  if (!s) return { status: "not_found" };
  if (s.ended) return { status: "ended", bubbles: [] };
  const left = remainingMs(id);
  if (left === null || left > 0) return { status: "running", remainingMs: left };
  if (chatLocks.has(id)) return { status: "busy" }; // a reply is being written: let it finish first

  const stepId = STEPS[s.stepIndex].id;
  // They designed a post but had not pressed "Use this one": hand in the latest draft so the work is not lost.
  let handIn: Parameters<typeof saveTurn>[1] = null;
  if (stepId === "make_post" && !listMessages(id).some((m) => m.role === "candidate" && m.imagePath)) {
    const drafts = listDrafts(id);
    const last = drafts[drafts.length - 1];
    const png = last ? draftPng(id, last.id) : null;
    if (last && png) {
      const messageId = newId();
      handIn = { id: messageId, text: studioTranscript(last, drafts), imagePath: saveImage(id, messageId, "image/png", new Uint8Array(png)), stepId };
    }
  }
  const bubbles = [
    `That's our ${TIME_LIMIT_MIN} minutes, so we'll stop here. Thank you for your time and effort today, ${firstName(s)}.`,
    "The team will read this chat and reply to you by email. It was good talking to you, all the best!",
  ].map((text) => ({ text, speaker: DEFAULT_SPEAKER }));
  saveTurn(id, handIn, bubbles, { stepIndex: s.stepIndex, turnsInStep: s.turnsInStep, ended: true, timedOut: true }, stepId);
  scheduleAutoScore(id);
  return { status: "ended", bubbles };
}

/** Closes the chat on time even if the candidate shut the tab. After a server restart, reopening the chat closes it instead. */
export function scheduleFinish(id: string): void {
  const t = setTimeout(() => {
    try {
      if (finishIfExpired(id).status === "busy") setTimeout(() => finishIfExpired(id), 60_000).unref?.();
    } catch {
      /* the next visit to the chat closes it */
    }
  }, TIME_LIMIT_MS + GRACE_MS + 5_000);
  t.unref?.();
}
