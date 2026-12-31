/** Pure data helpers for the HR view of Stage 4 chats (no auth, no React). */
import { STEPS, type Variants } from "./script";
import { speakerInfo } from "./speakers";
import { isPost, isPromptShot, postState } from "./post-step";
import { STUDIO_TAG } from "./studio-shared";
import { getSession, listDrafts, listMessages, listSessionSummaries, type Message, type Session, type SessionSummary, type StudioDraft } from "./store";

export const STEP_LABELS: Record<string, string> = {
  welcome: "Welcome",
  ai_approach: "AI approach",
  ai_challenge: "AI challenge",
  make_post: "Make the post",
  finance: "Finance role-play",
  objections: "Objections",
  close: "Close",
};

export const stepLabel = (id: string | null | undefined): string => (id ? (STEP_LABELS[id] ?? id) : "Before the first step");

export function currentStepId(s: Pick<Session, "stepIndex">): string {
  return STEPS[Math.min(Math.max(s.stepIndex, 0), STEPS.length - 1)].id;
}

export function variantLines(v: Variants): { label: string; value: string }[] {
  return [
    { label: "Post topic", value: v.postTopic },
    { label: "Finance persona", value: v.financePersona === "fd_uncle" ? "FD uncle" : "F&O nephew (Rohan)" },
    { label: "Objection set", value: v.objectionVariant },
  ];
}

/** One compact line for the list. */
export function variantSummary(v: Variants): string {
  return `${v.financePersona === "fd_uncle" ? "FD uncle" : "F&O nephew"} · Set ${v.objectionVariant}`;
}

export type PostKind = "studio" | "uploaded" | "none";

export function postKind(imageCount: number, firstImageText: string | null): PostKind {
  if (imageCount === 0) return "none";
  return firstImageText?.startsWith(STUDIO_TAG) ? "studio" : "uploaded";
}

export type ListRow = {
  id: string; name: string; email: string; startedAt: string; lastActivityAt: string;
  stepId: string; stepLabel: string; finished: boolean; post: PostKind; candidateMessages: number; variants: string;
};

export function toListRow(s: SessionSummary): ListRow {
  const stepId = currentStepId(s);
  return {
    id: s.id, name: s.name, email: s.email, startedAt: s.createdAt, lastActivityAt: s.lastActivityAt,
    stepId, stepLabel: stepLabel(stepId), finished: s.ended, post: postKind(s.imageCount, s.firstImageText),
    candidateMessages: s.candidateMessageCount, variants: variantSummary(s.variants),
  };
}

export function listRows(opts: { q?: string; status?: "in_progress" | "finished" | "" } = {}): ListRow[] {
  const needle = (opts.q ?? "").trim().toLowerCase();
  return listSessionSummaries()
    .map(toListRow)
    .filter((r) => (opts.status === "finished" ? r.finished : opts.status === "in_progress" ? !r.finished : true))
    .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.email.toLowerCase().includes(needle));
}

export type DetailMessage = {
  id: string; role: "bot" | "candidate"; text: string; createdAt: string; speakerId: string; speakerName: string; speakerColor: string;
  speakerInitial: string; stepId: string | null; imageUrl: string | null; imageLabel: string;
};
export type DetailDraft = { id: string; n: number; prompt: string; createdAt: string; imageUrl: string; submitted: boolean };
export type StepGroup = { stepId: string | null; label: string; messages: DetailMessage[] };

export type Detail = {
  id: string; name: string; email: string; phone: string | null; startedAt: string; endedAt: string | null; lastActivityAt: string; durationMs: number;
  finished: boolean; timedOut: boolean; stepLabel: string; variants: { label: string; value: string }[];
  groups: StepGroup[];
  post: { kind: PostKind; imageUrl: string | null; submittedDraftN: number | null; drafts: DetailDraft[]; prompt: { text: string; imageUrl: string | null } | null };
  facts: { perStep: { stepId: string; label: string; total: number; candidate: number }[]; totalMessages: number; candidateMessages: number; avgReplyChars: number };
};

/** "[Studio post] ... (draft 2 of 3, ..." gives 2. */
export function submittedDraftN(text: string | null): number | null {
  const m = text?.startsWith(STUDIO_TAG) ? /\(draft (\d+) of/.exec(text) : null;
  return m ? Number(m[1]) : null;
}

/** Prompts (the old studio trail, or the one shared with a screenshot) are not replies, so they stay out of the average. */
function replyText(m: Message): string {
  return m.text.startsWith(STUDIO_TAG) || isPromptShot(m) ? "" : m.text;
}

export function buildDetail(session: Session, messages: Message[], drafts: StudioDraft[]): Detail {
  const base = `/api/admin/stage4/${session.id}`;
  const dm: DetailMessage[] = messages.map((m) => {
    const sp = speakerInfo(m.role === "candidate" ? null : m.speaker);
    return {
      id: m.id, role: m.role, text: m.text, createdAt: m.createdAt,
      speakerId: m.role === "candidate" ? "candidate" : sp.id, speakerName: m.role === "candidate" ? session.name : sp.name,
      speakerColor: m.role === "candidate" ? "#4a5568" : sp.color, speakerInitial: m.role === "candidate" ? (session.name[0] ?? "C").toUpperCase() : sp.initial,
      stepId: m.stepId, imageUrl: m.imagePath ? `${base}/image/${m.id}` : null,
      imageLabel: isPromptShot(m) ? "Screenshot of their prompt" : "Candidate upload",
    };
  });
  const groups: StepGroup[] = [];
  for (const m of dm) {
    const last = groups[groups.length - 1];
    if (last && last.stepId === m.stepId) last.messages.push(m);
    else groups.push({ stepId: m.stepId, label: stepLabel(m.stepId), messages: [m] });
  }
  const imageMsgs = messages.filter(isPost);
  const made = postState(messages);
  // The latest image is the post HR should judge; earlier ones are replaced uploads.
  const final = imageMsgs[imageMsgs.length - 1] ?? null;
  const kind = postKind(imageMsgs.length, imageMsgs[0]?.text ?? null);
  const finalKind: PostKind = final ? (final.text.startsWith(STUDIO_TAG) ? "studio" : "uploaded") : "none";
  const subN = final ? submittedDraftN(final.text) : null;
  const order = STEPS.map((s) => s.id);
  const perStep = order
    .map((id) => {
      const inStep = messages.filter((m) => m.stepId === id);
      return { stepId: id, label: stepLabel(id), total: inStep.length, candidate: inStep.filter((m) => m.role === "candidate").length };
    })
    .filter((s) => s.total > 0);
  const replies = messages.filter((m) => m.role === "candidate").map(replyText).filter((t) => t.length > 0);
  const last = messages.length ? messages[messages.length - 1].createdAt : session.createdAt;
  const durationMs = Math.max(0, Date.parse(last) - Date.parse(session.createdAt));
  return {
    id: session.id, name: session.name, email: session.email, phone: session.phone, startedAt: session.createdAt, endedAt: session.ended ? last : null,
    lastActivityAt: last, durationMs, finished: session.ended, timedOut: session.timedOut, stepLabel: stepLabel(currentStepId(session)),
    variants: variantLines(session.variants), groups,
    post: {
      kind: kind === "none" ? "none" : finalKind,
      imageUrl: final ? `${base}/image/${final.id}` : null,
      submittedDraftN: subN,
      prompt: made.promptText || made.promptShot ? { text: made.promptText, imageUrl: made.promptShot ? `${base}/image/${made.promptShot.id}` : null } : null,
      drafts: drafts.map((d) => ({ id: d.id, n: d.n, prompt: d.prompt, createdAt: d.createdAt, imageUrl: `${base}/draft/${d.id}`, submitted: d.n === subN })),
    },
    facts: {
      perStep, totalMessages: messages.length, candidateMessages: messages.filter((m) => m.role === "candidate").length,
      avgReplyChars: replies.length ? Math.round(replies.reduce((a, t) => a + t.length, 0) / replies.length) : 0,
    },
  };
}

export function getDetail(id: string): Detail | null {
  const s = getSession(id);
  return s ? buildDetail(s, listMessages(id), listDrafts(id)) : null;
}

/** Plain text for pasting into notes. */
export function transcriptText(d: Detail): string {
  const lines = [`${d.name} <${d.email}>${d.phone ? `, +91 ${d.phone}` : ""}`, `Started ${d.startedAt}${d.endedAt ? `, ended ${d.endedAt}${d.timedOut ? ` (time ran out at ${d.stepLabel})` : ""}` : " (in progress)"}`];
  for (const v of d.variants) lines.push(`${v.label}: ${v.value}`);
  for (const g of d.groups) {
    lines.push("", `== ${g.label} ==`);
    for (const m of g.messages) lines.push(`[${m.createdAt.slice(11, 16)}] ${m.speakerName}: ${m.text}${m.imageUrl ? ` [${m.imageLabel.toLowerCase()}]` : ""}`);
  }
  return lines.join("\n");
}
