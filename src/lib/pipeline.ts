import { LEGACY_STATUS, PIPELINE, type PipelineStage, type Status } from "./statuses";

/**
 * Where a stage sits in the pipeline: 0 to 4 for the five columns, 5 for Selected (past the last
 * column), -1 for stages outside it (In progress, Rejected). Old stage names count as their new one.
 */
export function stageIndex(status: string): number {
  const s = LEGACY_STATUS[status] ?? status;
  if (s === "Selected") return PIPELINE.length;
  if (s === "Cancelled: tab switching") return 0; // the chat did end, under an older rule
  return (PIPELINE as readonly string[]).indexOf(s);
}

/** The column a candidate shows in on the board, or null when they're not on it. */
export function boardColumn(status: Status): PipelineStage | null {
  if (status === "Cancelled: tab switching") return "Chat completed";
  return (PIPELINE as readonly string[]).includes(status) ? (status as PipelineStage) : null;
}

type FunnelCandidate = { id: string; status: Status; endedAt: string | null };
type FunnelHistory = { candidateId: string; toStatus: string };

export type FunnelStep = {
  stage: PipelineStage;
  /** Everyone who ever got this far, including those who moved on, were selected or were rejected later. */
  reached: number;
  /** Share of the previous step that reached this one, 0 to 100. Null for the first step. */
  fromPrevious: number | null;
};

/** How far each candidate got, from their current stage and every stage they've ever been in. */
export function funnel(candidates: FunnelCandidate[], history: FunnelHistory[]): { started: number; steps: FunnelStep[] } {
  const furthest = new Map<string, number>();
  for (const c of candidates) furthest.set(c.id, Math.max(stageIndex(c.status), c.endedAt ? 0 : -1));
  for (const h of history) {
    const prev = furthest.get(h.candidateId);
    if (prev !== undefined) furthest.set(h.candidateId, Math.max(prev, stageIndex(h.toStatus)));
  }
  const reached = PIPELINE.map((_, i) => [...furthest.values()].filter((f) => f >= i).length);
  return {
    started: candidates.length,
    steps: PIPELINE.map((stage, i) => ({
      stage,
      reached: reached[i],
      fromPrevious: i === 0 ? null : reached[i - 1] ? Math.round((reached[i] / reached[i - 1]) * 100) : 0,
    })),
  };
}

/** When the candidate entered their current stage: the last change into it, else when the chat ended. */
export function enteredStageAt(c: { id: string; status: Status; endedAt: string | null; createdAt: string }, history: (FunnelHistory & { createdAt: string })[]): string {
  let at: string | null = null;
  for (const h of history) if (h.candidateId === c.id && h.toStatus === c.status) at = h.createdAt;
  return at ?? c.endedAt ?? c.createdAt;
}
