import type { ReactNode } from "react";
import { Notice } from "./Notice";
import { GradeTile } from "./GradeLogo";

export type Role = "assistant" | "candidate" | "notice";
export type Msg = { id: string; role: Role; text: string; createdAt?: string };

/** Hour and minute in the browser's own locale and time zone. */
export function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/**
 * Splits the conversation for the spotlight layout:
 * - spotlight: the question being asked now (or the reply streaming in),
 * - echo: the candidate's answer just before it, shown small above the question,
 * - after: notices and an unanswered message that came after the question,
 * - thread: everything earlier, shown as a quiet transcript.
 */
export function splitConversation(messages: Msg[], streaming: boolean) {
  if (streaming) {
    let end = messages.length;
    while (end > 0 && messages[end - 1].role !== "assistant") end--;
    const tail = messages.slice(end);
    const echo = [...tail].reverse().find((m) => m.role === "candidate") ?? null;
    return { thread: messages.slice(0, end), echo, spotlight: null, after: tail.filter((m) => m !== echo) };
  }
  let s = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") { s = i; break; }
  if (s < 0) return { thread: [], echo: null, spotlight: null, after: messages };
  let e = -1;
  for (let i = s - 1; i >= 0; i--) if (messages[i].role === "candidate") { e = i; break; }
  const echo = e >= 0 ? messages[e] : null;
  return {
    thread: messages.slice(0, s).filter((m) => m !== echo),
    echo,
    spotlight: messages[s],
    after: messages.slice(s + 1),
  };
}

/** One line of the earlier transcript. */
export function ThreadItem({ m }: { m: Msg }) {
  if (m.role === "notice") return <Notice text={m.text} quiet />;
  const you = m.role === "candidate";
  const t = formatTime(m.createdAt);
  return (
    <div className="thread__item" data-who={you ? "you" : "grade"}>
      <span className="thread__who">
        {you ? "You" : "Grade"}
        {t && <time dateTime={m.createdAt}>{t}</time>}
      </span>
      <p className="thread__text">{m.text}</p>
    </div>
  );
}

/** The candidate's latest answer, shown small above the next question. */
export function Echo({ m }: { m: Msg }) {
  return (
    <div className="echo">
      <span className="echo__who">You</span>
      <p className="echo__text">{m.text}</p>
    </div>
  );
}

/** Who is speaking in the spotlight. */
export function Speaker({ children }: { children?: ReactNode }) {
  return (
    <div className="speaker">
      <GradeTile size={26} round />
      <span>Grade</span>
      {children}
    </div>
  );
}

export function Typing() {
  return (
    <div className="question question--typing" role="status" aria-label="Grade is typing">
      {[0, 1, 2].map((i) => (
        <span key={i} aria-hidden className="typing-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </div>
  );
}
