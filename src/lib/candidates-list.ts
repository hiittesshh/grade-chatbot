import "server-only";
import { listRows, type ListRow } from "@/lib/stage4/admin-view";
import { latestDoneBySession } from "@/lib/stage4/score-store";
import type { Recommendation } from "@/lib/stage4/scorecard";
import type { Stage2Candidate } from "@/lib/stage2-client";

export type Stage2Chip = "" | "shortlisted" | "maybe" | "not_eligible";
export const STAGE2_CHIPS: { key: Stage2Chip; label: string }[] = [
  { key: "", label: "All" },
  { key: "shortlisted", label: "Shortlisted" },
  { key: "maybe", label: "Maybe" },
  { key: "not_eligible", label: "Not eligible yet" },
];

export const parseChip = (v: string): Stage2Chip => (STAGE2_CHIPS.some((c) => c.key === v) ? (v as Stage2Chip) : "");

export function filterStage2(rows: Stage2Candidate[], chip: Stage2Chip): Stage2Candidate[] {
  if (chip === "shortlisted") return rows.filter((r) => r.decision === "shortlisted");
  if (chip === "maybe") return rows.filter((r) => r.decision === "maybe");
  if (chip === "not_eligible") return rows.filter((r) => !r.eligible);
  return rows;
}

export type Stage4Row = ListRow & { overall: number | null; recommendation: Recommendation | null };

/** One row per Stage 4 chat session, newest first, with the latest finished score. `q` matches name or email. */
export function stage4Rows(q: string): { total: number; rows: Stage4Row[] } {
  const scores = latestDoneBySession();
  const all = listRows();
  const needle = q.trim().toLowerCase();
  const rows = (needle ? listRows({ q: needle }) : all).map((r) => {
    const sc = scores.get(r.id)?.scorecard ?? null;
    return { ...r, overall: sc ? sc.overall : null, recommendation: sc ? sc.recommendation : null };
  });
  return { total: all.length, rows };
}
