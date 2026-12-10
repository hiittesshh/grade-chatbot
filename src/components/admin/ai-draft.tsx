import { Card } from "@/components/ui";
import type { Candidate, EvaluationRow } from "@/lib/db";
import type { StoredEvaluation } from "@/lib/evaluation/evaluate";
import { CRITERIA, recommend } from "@/lib/evaluation/rubric";
import { draftScores } from "@/lib/admin-view";
import { weightedScore } from "@/lib/evaluation/rubric";
import { AutoRefresh } from "./auto-refresh";
import { BandChip } from "./bits";
import { RerunButton } from "./rerun-button";

const CONFIDENCE = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" } as const;

export function AiDraft({ c, evaluation }: { c: Candidate; evaluation: EvaluationRow<StoredEvaluation> | null }) {
  const head = (
    <div className="mb-3">
      <h2 className="text-[15px] font-semibold text-ink">AI draft</h2>
      <p className="text-xs text-ink-3">A first read by AI, from the chat only. HR decides.</p>
    </div>
  );

  let body: React.ReactNode;
  if (!c.endedAt) {
    body = <p className="text-sm text-ink-2">Chat still in progress. The draft starts when it ends.</p>;
  } else if (evaluation?.state === "pending") {
    body = (
      <p role="status" className="text-sm text-ink-2">
        Drafting…
        <AutoRefresh />
      </p>
    );
  } else if (!evaluation || evaluation.state === "failed" || !evaluation.result) {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-ink-2">
          {evaluation?.state === "failed" ? "The AI draft didn't work." : "There is no AI draft yet."}
        </p>
        {evaluation?.error && <p className="line-clamp-3 break-words rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{evaluation.error}</p>}
        <RerunButton candidateId={c.id} />
      </div>
    );
  } else {
    const ev = evaluation.result;
    const scores = draftScores(ev);
    const total = weightedScore(scores);
    const rec = recommend(scores);
    body = (
      <div className="space-y-5">
        <p className="text-sm leading-relaxed text-ink">{ev.ai.summary}</p>

        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-sunken px-4 py-3">
          <div>
            <p className="text-xs text-ink-3">Weighted total (AI draft)</p>
            <p className="text-2xl font-semibold tabular-nums text-ink">{total === null ? "–" : total.toFixed(2)}</p>
          </div>
          {rec && <BandChip band={rec.band} label={rec.label} />}
          <p className="basis-full text-xs text-ink-3">{rec ? rec.reason : "Some criteria have no score, so there is no total."}</p>
        </div>

        <ul className="divide-y divide-line">
          {CRITERIA.map((cr) => {
            const r = ev.ai.criteria[cr.key];
            const review = ev.needsReview.includes(cr.key);
            return (
              <li key={cr.key} className="space-y-2 py-4 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">
                    {cr.label} <span className="font-normal text-ink-3">· {Math.round(cr.weight * 100)}%</span>
                  </h3>
                  <p className="shrink-0 text-sm font-semibold tabular-nums text-ink">
                    {r.score === null ? <span className="font-normal text-ink-3">Not enough evidence</span> : `${r.score} of 4`}
                  </p>
                </div>
                {review && (
                  <p role="note" className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-[13px] text-ink">
                    <span className="font-semibold">Needs review:</span> a quote wasn&apos;t found in the chat. Don&apos;t trust this score until you check.
                  </p>
                )}
                <p className="text-sm text-ink-2">{r.rationale}</p>
                {r.evidence.length > 0 && (
                  <ul className="space-y-1.5">
                    {r.evidence.map((q, i) => {
                      const bad = ev.quoteIssues[cr.key]?.includes(q);
                      return (
                        <li key={i}>
                          <blockquote className="border-l-2 border-ink/20 pl-3 text-sm italic text-ink-2">
                            “{q}”
                            {bad && <span className="ml-2 text-xs not-italic text-warn">Not found in the chat</span>}
                          </blockquote>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="text-xs text-ink-3">{CONFIDENCE[r.confidence]}</p>
              </li>
            );
          })}
        </ul>
        <RerunButton candidateId={c.id} label="Draft again" />
      </div>
    );
  }

  return (
    <Card className="p-5" >
      <div id="ai-draft" className="scroll-mt-5">
        {head}
        {body}
      </div>
    </Card>
  );
}
