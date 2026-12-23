import "server-only";
import { listCandidates, type Candidate } from "@/lib/db";
import { getStage2Summary, type Stage2Result } from "@/lib/stage2-client";
import { listSessionsByEmail, type Session } from "@/lib/stage4/store";
import { latestDoneScore, type ScoreRecord } from "@/lib/stage4/score-store";
import { currentStepId, stepLabel } from "@/lib/stage4/admin-view";

export type PersonStage4 = { session: Session; step: string; finished: boolean; score: ScoreRecord | null };
export type Person = {
  email: string;
  stage1: Candidate | null;
  stage2: Stage2Result;
  stage4: PersonStage4[];
  /** True when nothing was found in any stage (Stage 2 being down does not count as found). */
  empty: boolean;
};

export { personHref } from "@/lib/people-href";

/** Merges one person's Stage 1, Stage 2 and Stage 4 records. Email is matched lower-cased and trimmed. Never throws on Stage 2 trouble. */
export async function getPerson(rawEmail: string): Promise<Person> {
  const email = rawEmail.trim().toLowerCase();
  const stage1 = listCandidates().find((c) => c.email.trim().toLowerCase() === email) ?? null;
  const stage2 = await getStage2Summary(email);
  const stage4 = listSessionsByEmail(email).map((session) => ({
    session,
    step: stepLabel(currentStepId(session)),
    finished: session.ended,
    score: latestDoneScore(session.id),
  }));
  const empty = !stage1 && stage4.length === 0 && stage2.ok && !stage2.data.found;
  return { email, stage1, stage2, stage4, empty };
}
