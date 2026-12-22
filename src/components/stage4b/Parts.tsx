import Link from "next/link";

export const STEP_LABELS: Record<string, string> = {
  welcome: "Hello",
  ai_approach: "Your approach",
  ai_challenge: "Your tools",
  make_post: "Make the post",
  finance: "Finance",
  objections: "Feedback",
  close: "Wrap-up",
};
export const STEP_IDS = Object.keys(STEP_LABELS);

export function TopBar({ stepId, ended }: { stepId?: string; ended?: boolean }) {
  const idx = Math.max(0, stepId ? STEP_IDS.indexOf(stepId) : 0);
  return (
    <header className="b-top">
      <div className="b-top-in">
        <Link className="b-mark" href="/s4b">
          <span className="b-mark-name">Grade Capital</span>
          <span className="b-mark-sub">Hiring</span>
        </Link>
        {stepId !== undefined && (
          <div className="b-steps">
            <div className="b-steps-bar" aria-hidden>
              {STEP_IDS.map((s, i) => (
                <i key={s} data-s={ended || i < idx ? "done" : i === idx ? "here" : "next"} />
              ))}
            </div>
            <p className="b-steps-label" aria-live="polite" style={{ margin: 0 }}>
              {ended ? (
                <b>Finished</b>
              ) : (
                <>
                  <span>Step {idx + 1} of {STEP_IDS.length} · </span>
                  <b>{STEP_LABELS[STEP_IDS[idx]]}</b>
                </>
              )}
            </p>
          </div>
        )}
      </div>
    </header>
  );
}
