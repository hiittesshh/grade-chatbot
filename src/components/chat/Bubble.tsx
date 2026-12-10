import type { ReactNode } from "react";
import { Notice } from "./Notice";

export type Role = "assistant" | "candidate" | "notice";
export type Msg = { id: string; role: Role; text: string; createdAt?: string };

/** Hour and minute in the browser's own locale and time zone. */
export function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Grade's mark beside the first message of a group. */
function Mark() {
  return (
    <span aria-hidden className="bubble__mark">
      G
    </span>
  );
}

function Time({ iso, who }: { iso?: string; who: string }) {
  const t = formatTime(iso);
  if (!t) return null;
  return (
    <time dateTime={iso} className="bubble__time">
      <span className="sr-only">{who}, </span>
      {t}
    </time>
  );
}

/** One run of messages from the same speaker, with a small time under the last one. */
function Group({ role, messages }: { role: "assistant" | "candidate"; messages: Msg[] }) {
  const last = messages[messages.length - 1];
  if (role === "candidate") {
    return (
      <div className="bubble-group bubble-group--you arrive">
        {messages.map((m) => (
          <p key={m.id} className="bubble bubble--you">
            {m.text}
          </p>
        ))}
        <Time iso={last.createdAt} who="You" />
      </div>
    );
  }
  return (
    <div className="bubble-group arrive">
      <Mark />
      <div className="bubble-group__col">
        {messages.map((m) => (
          <p key={m.id} className="bubble bubble--grade">
            {m.text}
          </p>
        ))}
        <Time iso={last.createdAt} who="Grade" />
      </div>
    </div>
  );
}

/** Shell for a bubble that is still streaming in (no time yet) or showing the typing indicator. */
function Live({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="bubble-group" role={label ? "status" : undefined} aria-label={label}>
      <Mark />
      <div className="bubble-group__col">{children}</div>
    </div>
  );
}

export function Typing() {
  return (
    <Live label="Grade is typing">
      <span className="bubble bubble--grade bubble--typing">
        {[0, 1, 2].map((i) => (
          <span key={i} aria-hidden className="typing-dot" style={{ animationDelay: `${i * 160}ms` }} />
        ))}
      </span>
    </Live>
  );
}

/** The whole conversation: grouped bubbles, notices between them, and the reply still arriving. */
export function MessageList({ messages, draft }: { messages: Msg[]; draft: string | null }) {
  const items: ReactNode[] = [];
  let run: Msg[] = [];
  const flush = () => {
    if (!run.length) return;
    items.push(<Group key={run[0].id} role={run[0].role as "assistant" | "candidate"} messages={run} />);
    run = [];
  };
  for (const m of messages) {
    if (m.role === "notice") {
      flush();
      items.push(<Notice key={m.id} text={m.text} />);
    } else {
      if (run.length && run[0].role !== m.role) flush();
      run.push(m);
    }
  }
  flush();
  return (
    <>
      {items}
      {draft !== null &&
        (draft ? (
          <Live>
            <p className="bubble bubble--grade">{draft}</p>
          </Live>
        ) : (
          <Typing />
        ))}
    </>
  );
}
