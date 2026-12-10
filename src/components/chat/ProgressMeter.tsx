/**
 * Segmented progress with "Step 3 of 6" beside it. Topic names are never shown:
 * candidates shouldn't know what each part of the chat is meant to find out.
 */
export function ProgressMeter({ count, index, ended }: { count: number; index: number; ended: boolean }) {
  if (count === 0) return null;
  const here = Math.min(index, count - 1);
  const text = ended ? "Finished" : `Step ${here + 1} of ${count}`;
  return (
    <div className="progress">
      <div className="progress__segs" aria-hidden>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className="progress__seg" data-state={ended || i < here ? "done" : i === here ? "here" : "next"} />
        ))}
      </div>
      <p className="progress__text" aria-live="polite">
        {text}
      </p>
    </div>
  );
}
