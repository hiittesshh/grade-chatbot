export type EndedReason = "completed" | "tab_switching" | "message_limit" | "left_early" | null;

const HEAD: Record<"completed" | "tab_switching" | "message_limit" | "left_early", { title: (n: string) => string; body: string }> = {
  completed: { title: (n) => `That's everything, thank you${n}.`, body: "Thanks for sharing how you think. You can close this page now." },
  tab_switching: { title: () => "This chat has ended", body: "It ended because you left the page more than 3 times. Our team will still read what you shared." },
  message_limit: { title: (n) => `That's plenty, thank you${n}.`, body: "We've reached the most messages one chat can hold. Our team will read what you shared." },
  left_early: { title: (n) => `Thanks for your time${n}`, body: "You chose to end the chat early. That's fine. Our team will still read what you shared." },
};

function Tick() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
      <path d="M4.5 11.5 9 16l8.5-9.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
    </svg>
  );
}

function Stop() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      <path d="M10 5v6M10 14v1" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
    </svg>
  );
}

export function EndCard({ reason, firstName }: { reason: EndedReason; firstName: string }) {
  const variant = reason ?? "completed";
  const head = HEAD[variant];
  const name = firstName ? `, ${firstName}` : "";
  return (
    <section className="endcard arrive" data-endcard={variant} aria-labelledby="end-h">
      <div className="endcard__head">
        <span className="endcard__icon" aria-hidden>
          {variant === "completed" ? <Tick /> : <Stop />}
        </span>
        <div>
          <h2 id="end-h" className="display endcard__title">
            {head.title(name)}
          </h2>
          <p className="endcard__lede">{head.body}</p>
        </div>
      </div>
      <div className="endcard__body">
        <div>
          <h3 className="label endcard__h">What happens next</h3>
          <ol className="endcard__list endcard__list--n">
            <li>
              <span className="rows__n">1</span>
              <span>Our team reads your chat.</span>
            </li>
            <li>
              <span className="rows__n">2</span>
              <span>We reply to you by email.</span>
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}
