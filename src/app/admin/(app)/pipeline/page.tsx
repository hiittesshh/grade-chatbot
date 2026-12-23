import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { lastBackupAt, listAllHistory, listCandidates, listEvaluations, listHrScores } from "@/lib/db";
import type { StoredEvaluation } from "@/lib/evaluation/evaluate";
import { scoreView } from "@/lib/admin-view";
import { boardColumn, enteredStageAt, funnel } from "@/lib/pipeline";
import { Board, type BoardCard } from "@/components/admin/pipeline-board";
import { relTime } from "@/components/admin/util";

export const metadata = { title: "Pipeline · Grade HR" };

export default async function PipelinePage() {
  await requireSession();
  const candidates = listCandidates();
  const history = listAllHistory();
  const evaluations = listEvaluations<StoredEvaluation>();
  const hrScores = listHrScores();

  const cards: BoardCard[] = [];
  for (const c of candidates) {
    const column = boardColumn(c.status);
    if (!column) continue;
    const ev = evaluations.get(c.id);
    const view = scoreView(hrScores.get(c.id) ?? [], ev?.state === "done" ? ev.result : null);
    cards.push({
      id: c.id,
      name: c.fullName,
      experience: c.experience,
      status: column,
      oldRule: c.status === "Cancelled: tab switching",
      enteredAt: enteredStageAt(c, history),
      score: view.total,
      scoreSource: view.source,
      band: view.band ? { band: view.band.band, label: view.band.label } : null,
    });
  }

  const { started, steps } = funnel(candidates, history);
  const count = (s: string) => candidates.filter((c) => c.status === s).length;
  const outside = [
    { label: "still chatting", status: "In progress", n: count("In progress") },
    { label: "selected", status: "Selected", n: count("Selected") },
    { label: "rejected", status: "Rejected", n: count("Rejected") },
  ].filter((o) => o.n > 0);
  const backup = lastBackupAt();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Pipeline</h1>
          <p className="m-0 text-[15px] text-ink-2">
            {started} started the chat, {steps[0].reached} finished it. Drag a card to move it.
          </p>
        </div>
        {outside.length > 0 && (
          <p className="text-sm text-ink-3">
            Not on the board:{" "}
            {outside.map((o, i) => (
              <span key={o.status}>
                {i > 0 && ", "}
                <Link href={`/admin/stage1?status=${encodeURIComponent(o.status)}`} className="link">
                  {o.n} {o.label}
                </Link>
              </span>
            ))}
          </p>
        )}
      </div>

      <Board cards={cards} funnel={steps} />

      <p className="text-xs text-ink-3">
        Candidates are never deleted: rejected ones stay in the list with their chat.{" "}
        {backup ? `Last automatic backup ${relTime(backup.toISOString())}.` : "The first automatic backup runs a few seconds after the server starts."}
      </p>
    </div>
  );
}
