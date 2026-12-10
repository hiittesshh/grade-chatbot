import type { HrScore, Message } from "./db";
import { LINK_RE, type StoredEvaluation } from "./evaluation/evaluate";
import { CRITERIA, CRITERION_KEYS, recommend, weightedScore, type CriterionScores } from "./evaluation/rubric";

/** Average of several reviewers' scores, per criterion. */
export function averageScores(scores: HrScore[]): Partial<CriterionScores> {
  if (!scores.length) return {};
  const out: Partial<CriterionScores> = {};
  for (const k of CRITERION_KEYS) out[k] = scores.reduce((sum, s) => sum + s[k], 0) / scores.length;
  return out;
}

/** The AI's scores, or an empty object unless all four criteria were scored. */
export function draftScores(ev: StoredEvaluation | null | undefined): Partial<CriterionScores> {
  if (!ev) return {};
  const out: Partial<CriterionScores> = {};
  for (const c of CRITERIA) {
    const s = ev.ai.criteria[c.key].score;
    if (s === null) return {};
    out[c.key] = s;
  }
  return out;
}

export function hasLinks(messages: Message[]): boolean {
  return messages.some((m) => m.role === "candidate" && (m.text.match(LINK_RE)?.length ?? 0) > 0);
}

export type ScoreView = { total: number | null; source: "hr" | "ai" | null; band: ReturnType<typeof recommend> };

/** HR average when any HR score exists, otherwise the AI draft. */
export function scoreView(hr: HrScore[], ev: StoredEvaluation | null | undefined): ScoreView {
  const scores = hr.length ? averageScores(hr) : draftScores(ev);
  const total = weightedScore(scores);
  return { total, source: total === null ? null : hr.length ? "hr" : "ai", band: recommend(scores) };
}
