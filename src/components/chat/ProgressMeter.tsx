import type { CSSProperties } from "react";

/**
 * The progress path: one dot per step on a line that fills as the chat moves on, with "Step 3 of 5"
 * beside it. Topic names are never shown: candidates shouldn't know what each part is meant to find out.
 */
export function ProgressMeter({ count, index, ended }: { count: number; index: number; ended: boolean }) {
  if (count === 0) return null;
  const here = Math.min(index, count - 1);
  const text = ended ? "Finished" : `Step ${here + 1} of ${count}`;
  const filled = ended ? 1 : count > 1 ? here / (count - 1) : 0;
  return (
    <div className="progress">
      <div className="progress__path" aria-hidden style={{ "--p": filled } as CSSProperties}>
        <span className="progress__track" />
        <span className="progress__fill" />
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className="progress__dot" data-state={ended || i < here ? "done" : i === here ? "here" : "next"} />
        ))}
      </div>
      <p className="progress__text" aria-live="polite">
        {text}
      </p>
    </div>
  );
}
