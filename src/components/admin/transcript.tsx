import type { Message } from "@/lib/db";
import { TOPICS } from "@/lib/interview/script";
import { cx, fmtTime, safeHref } from "./util";

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+|\bwww\.[^\s<>"')]+/gi;

/** Turns links in a candidate's message into safe anchors. Everything else stays plain text. */
function Linkified({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    const href = safeHref(raw);
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      href ? (
        <a key={start} href={href} target="_blank" rel="noopener noreferrer" className="link break-all">
          {raw}
        </a>
      ) : (
        raw
      ),
    );
    last = start + raw.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

const topicTitle = (key: string) => TOPICS.find((t) => t.key === key)?.title ?? key;

export function Transcript({ messages, candidateName }: { messages: Message[]; candidateName: string }) {
  if (!messages.length) return <p className="text-sm text-ink-3">No messages yet.</p>;
  const labels = new Map<string, string>();
  let lastTopic: string | null = null;
  for (const m of messages) {
    if (m.role === "notice") continue;
    if (m.topic !== lastTopic) labels.set(m.id, topicTitle(m.topic));
    lastTopic = m.topic;
  }
  const first = candidateName.split(" ")[0] || "Candidate";
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        const label = labels.get(m.id);
        return (
          <li key={m.id} className="space-y-3">
            {label && (
              <p className="flex items-center gap-3 pt-2 text-xs font-medium text-ink-3">
                <span className="h-px flex-1 bg-line" aria-hidden />
                {label}
                <span className="h-px flex-1 bg-line" aria-hidden />
              </p>
            )}
            {m.role === "notice" ? (
              <p className="mx-auto max-w-[36rem] rounded-full bg-sunken px-3 py-1 text-center text-xs text-ink-3">{m.text}</p>
            ) : (
              <div className={cx("flex", m.role === "candidate" ? "justify-end" : "justify-start")}>
                <div className={cx("max-w-[85%] min-w-0", m.role === "candidate" ? "text-right" : "text-left")}>
                  <div
                    className={cx(
                      "inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-left text-sm leading-relaxed",
                      m.role === "candidate" ? "rounded-br-md bg-brand-soft text-ink" : "rounded-bl-md border border-line bg-surface text-ink",
                    )}
                  >
                    {m.role === "candidate" ? <Linkified text={m.text} /> : m.text}
                  </div>
                  {m.image && (
                    <a href={`/api/admin/screenshot/${m.image}`} target="_blank" rel="noopener noreferrer" className="mt-1.5 block" title="Open the screenshot full size">
                      {/* eslint-disable-next-line @next/next/no-img-element -- served by an HR-only route, not optimisable */}
                      <img
                        src={`/api/admin/screenshot/${m.image}`}
                        alt={`Screenshot shared by ${first}`}
                        loading="lazy"
                        className="ml-auto max-h-80 max-w-full rounded-xl border border-line object-contain"
                      />
                    </a>
                  )}
                  <p className="mt-0.5 px-1 text-[11px] text-ink-3">
                    {m.role === "candidate" ? first : "Grade AI"}, {fmtTime(m.createdAt)}
                  </p>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
