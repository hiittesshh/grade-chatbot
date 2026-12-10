export type EndedReason = "completed" | "tab_switching" | "message_limit" | "left_early" | null;

const HEAD: Record<"completed" | "tab_switching" | "message_limit" | "left_early", { title: (n: string) => string; body: string }> = {
  completed: { title: (n) => `That's everything, thank you${n}.`, body: "Thanks for sharing how you think. You can close this page now." },
  tab_switching: { title: () => "This chat has ended", body: "It ended because you left the page more than 3 times. Our team will still read what you shared." },
  message_limit: { title: (n) => `That's plenty, thank you${n}.`, body: "We've reached the most messages one chat can hold. Our team will read what you shared." },
  left_early: { title: (n) => `Thanks for your time${n}`, body: "You chose to end the chat early. That's fine. Our team will still read what you shared." },
};

function Tick() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      <path d="M6 12.5 10.2 16.5 18 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Stop() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
      <path d="M11 6v6.5M11 16v.01" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function EndCard({ reason, firstName }: { reason: EndedReason; firstName: string }) {
  const variant = reason ?? "completed";
  const head = HEAD[variant];
  const name = firstName ? `, ${firstName.charAt(0).toUpperCase()}${firstName.slice(1)}` : "";
  return (
    <section className="endcard arrive" data-endcard={variant} aria-labelledby="end-h">
      <span className="endcard__icon" aria-hidden>
        {variant === "completed" ? <Tick /> : <Stop />}
      </span>
      <h2 id="end-h" className="display endcard__title">
        {head.title(name)}
      </h2>
      <p className="endcard__lede">{head.body}</p>
      <div className="endcard__body">
        <h3 className="label endcard__h">What happens next</h3>
        <ol className="steps">
          <li>
            <span className="steps__n">1</span>
            Our team reads your chat
          </li>
          <li>
            <span className="steps__n">2</span>
            We reply to you by email
          </li>
          <li>
            <span className="steps__n">3</span>
            If you’re invited to an interview, we may ask about SEO, GEO and campaigns you’ve run, and ask you to walk us through your proof of work.
          </li>
        </ol>
      </div>
    </section>
  );
}
