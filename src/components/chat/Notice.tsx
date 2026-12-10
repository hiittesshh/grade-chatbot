type Severity = "info" | "caution" | "error";

/** How serious a tab-switch notice is, read from the "N of 3" it carries. */
function severityOf(text: string): Severity {
  if (/has ended/i.test(text)) return "error";
  const m = text.match(/(\d+) of (\d+)/);
  if (!m) return "info";
  const count = Number(m[1]);
  const allowed = Number(m[2]);
  if (count >= allowed) return "error";
  if (count >= allowed - 1) return "caution";
  return "info";
}

/** A system notice. `quiet` is the smaller form used in the earlier transcript. */
export function Notice({ text, quiet }: { text: string; quiet?: boolean }) {
  const level = severityOf(text);
  return (
    <p className={quiet ? "notice-row notice-row--quiet" : "notice-row arrive"} data-level={level}>
      <svg className="notice-row__icon" width="16" height="16" viewBox="0 0 18 18" aria-hidden>
        {level === "info" ? (
          <path d="M9 8v5M9 5v.5M9 16.2a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        ) : (
          <path d="M9 2.2 16.4 15H1.6L9 2.2ZM9 7v4M9 12.8v.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
      <span>{text}</span>
    </p>
  );
}
