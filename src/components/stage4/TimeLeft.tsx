/** The timer in the chat header. Quiet at first, amber in the last 3 minutes, red in the last one. */
export function TimeLeft({ sec }: { sec: number }) {
  const tone = sec <= 60 ? "last" : sec <= 180 ? "soon" : undefined;
  const spoken = sec === 0 ? "Time is up" : sec <= 60 ? "Less than 1 minute left" : sec <= 180 ? "Less than 3 minutes left" : sec <= 300 ? "Less than 5 minutes left" : "";
  return (
    <div className="timer" data-tone={tone}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="8" cy="9" r="5.5" />
        <path d="M8 6v3l2 1.2M6.3 1.5h3.4" />
      </svg>
      <span role="timer" aria-live="off">
        {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
        <span className="sr-only"> left</span>
      </span>
      <span className="sr-only" aria-live="polite">{spoken}</span>
    </div>
  );
}
