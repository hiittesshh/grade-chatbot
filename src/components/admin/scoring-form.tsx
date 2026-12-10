"use client";

import { useActionState, useState } from "react";
import { saveScoreAction, type ActionState } from "@/app/admin/actions";
import { Button } from "@/components/ui";
import { CRITERIA, recommend, weightedScore, type CriterionKey } from "@/lib/evaluation/rubric";
import { BandChip } from "./bits";
import { cx } from "./util";

/** Four criteria, 1 to 4 each. What the chosen number means shows underneath. */
export function ScoringForm({
  candidateId,
  initial,
  hasSaved,
}: {
  candidateId: string;
  initial: Partial<Record<CriterionKey, number>>;
  hasSaved: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveScoreAction, {});
  const [scores, setScores] = useState<Partial<Record<CriterionKey, number>>>(initial);

  const complete = CRITERIA.every((c) => typeof scores[c.key] === "number");
  const weighted = weightedScore(scores);
  const rec = recommend(scores);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      {CRITERIA.map((c) => {
        const v = scores[c.key];
        return (
          <fieldset key={c.key} className="min-w-0 space-y-1.5 border-0 p-0">
            <legend className="flex w-full items-baseline justify-between gap-2 text-sm">
              <span className="font-medium text-ink">{c.label}</span>
              <span className="text-xs text-ink-3">{Math.round(c.weight * 100)}%</span>
            </legend>
            <input type="hidden" name={c.key} value={v ?? ""} />
            <div role="radiogroup" aria-label={`${c.label} score`} className="grid grid-cols-4 gap-1.5">
              {([1, 2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={v === n}
                  aria-label={`${n}: ${c.anchors[n]}`}
                  onClick={() => setScores((s) => ({ ...s, [c.key]: n }))}
                  className={cx(
                    "h-9 rounded-full border text-sm font-medium tabular-nums transition-colors",
                    v === n ? "border-ink bg-ink text-paper" : "border-line-strong bg-surface text-ink-2 hover:border-ink/40 hover:text-ink",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            <p className="min-h-[2.25rem] text-xs leading-snug text-ink-3" aria-live="polite">
              {v ? c.anchors[v as 1 | 2 | 3 | 4] : "Pick 1 (weakest) to 4 (strongest)"}
            </p>
          </fieldset>
        );
      })}

      <div className="flex items-center justify-between gap-3 border-t border-line pt-4" aria-live="polite">
        <div>
          <p className="text-xs text-ink-3">Weighted total</p>
          <p className="text-2xl font-semibold tabular-nums text-ink">{weighted === null ? "–" : weighted.toFixed(2)}</p>
        </div>
        {rec && <BandChip band={rec.band} label={rec.label} />}
      </div>
      <p className="-mt-2 text-xs text-ink-3">A guide only. You decide.</p>

      {state.error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      {state.ok && !pending && (
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2 text-sm text-ok">
          {state.message}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={!complete || pending} busy={pending}>
        {hasSaved ? "Update my score" : "Save my score"}
      </Button>
    </form>
  );
}
