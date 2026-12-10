"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { useAwayWatch } from "./useAwayWatch";
import { saveChatId } from "./storage";
import { Wordmark } from "./DetailsScreen";
import { MessageList, type Msg } from "./Bubble";
import { Composer } from "./Composer";
import { EndCard, type EndedReason } from "./EndCard";
import { JumpToLatest } from "./JumpToLatest";
import { ProgressMeter } from "./ProgressMeter";
import { SwitchMeter } from "./SwitchMeter";

type ChatState = {
  firstName: string;
  ended: boolean;
  endedReason: EndedReason;
  switchCount: number;
  allowedSwitches: number;
  topicIndex: number;
  topicCount: number;
  messages: Msg[];
};
type Progress = { firstName: string; topicIndex: number; topicCount: number };
type SwitchResult = { count: number; allowed: number; notice: string | null; cancelled: boolean } | null;

const nowIso = () => new Date().toISOString();
const localId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2));

export function ChatScreen({ id }: { id: string }) {
  const [phase, setPhase] = useState<"loading" | "ready" | "missing">("loading");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState<string | null>(null); // the reply streaming in; "" = typing indicator
  const [ended, setEnded] = useState(false);
  const [endedReason, setEndedReason] = useState<EndedReason>(null);
  const [switches, setSwitches] = useState({ count: 0, allowed: 3 });
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [pasteNote, setPasteNote] = useState(false);
  const [unseen, setUnseen] = useState(false); // a reply arrived while the candidate was reading higher up
  const [progress, setProgress] = useState<Progress>({ firstName: "", topicIndex: 0, topicCount: 0 });

  const pageId = useRef(localId());
  const opened = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = draft !== null;

  const apply = useCallback((s: ChatState) => {
    setMessages(s.messages);
    setEnded(s.ended);
    setEndedReason(s.endedReason);
    setSwitches({ count: s.switchCount, allowed: s.allowedSwitches });
    setProgress({ firstName: s.firstName, topicIndex: s.topicIndex ?? 0, topicCount: s.topicCount ?? 0 });
  }, []);

  const refresh = useCallback(async (): Promise<ChatState | null> => {
    const res = await fetch(`/api/interviews/${id}`, { cache: "no-store" });
    if (!res.ok) return null;
    const s = (await res.json()) as ChatState;
    apply(s);
    return s;
  }, [id, apply]);

  /** Sends a message (or opens/retries when text is null) and streams the reply in. */
  const turn = useCallback(
    async (text: string | null) => {
      setError(null);
      if (text) setMessages((m) => [...m, { id: localId(), role: "candidate", text, createdAt: nowIso() }]);
      setDraft("");
      stick.current = true;
      let reply = "";
      try {
        const res = await fetch(`/api/interviews/${id}/turn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(text ? { text } : {}),
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setDraft(null);
          const s = await refresh();
          if (res.status === 409 || res.status === 410 || s?.ended) return;
          setError(data.error ?? "Something went wrong. Please try again.");
          return;
        }
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = "";
        let finished = false;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const ev = JSON.parse(line) as { type: string; text?: string; ended?: boolean; endedReason?: EndedReason; message?: string; topicIndex?: number };
            if (ev.type === "delta") {
              reply += ev.text ?? "";
              setDraft(reply);
              if (!stick.current) setUnseen(true);
            } else if (ev.type === "done") {
              finished = true;
              if (typeof ev.topicIndex === "number") setProgress((p) => ({ ...p, topicIndex: ev.topicIndex! }));
              if (reply) {
                setMessages((m) => [...m, { id: localId(), role: "assistant", text: reply, createdAt: nowIso() }]);
                if (!stick.current) setUnseen(true);
              }
              setDraft(null);
              if (ev.ended) {
                setEnded(true);
                setEndedReason(ev.endedReason ?? "completed");
              }
            } else if (ev.type === "error") {
              setError(ev.message ?? "The reply got cut off. Please try again.");
            }
          }
        }
        if (!finished) {
          setDraft(null);
          await refresh();
          setError((e) => e ?? "The reply got cut off. Please try again.");
        }
      } catch {
        setDraft(null);
        await refresh().catch(() => null);
        setError("We lost the connection. Check your internet and try again.");
      }
    },
    [id, refresh],
  );

  // Load the chat, register this page (a reload counts as one switch), then open the chat if needed.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    (async () => {
      const s = await refresh().catch(() => null);
      if (!s) {
        setPhase("missing");
        return;
      }
      saveChatId(id);
      const owed = !s.ended && !s.messages.some((m) => m.role !== "notice");
      if (owed) setDraft(""); // typing dots at once, so the chat never looks idle before the greeting
      setPhase("ready");
      const ev = await fetch(`/api/interviews/${id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "open", pageId: pageId.current }),
      })
        .then((r) => r.json() as Promise<{ switch?: SwitchResult }>)
        .catch(() => null);
      if (ev?.switch) {
        const latest = await refresh();
        if (latest?.ended) {
          setDraft(null);
          return;
        }
      }
      if (s.ended) return;
      const spoken = s.messages.filter((m) => m.role !== "notice");
      if (spoken.length === 0) void turn(null);
      else if (spoken[spoken.length - 1].role === "candidate") setError("The last reply didn't come through.");
    })();
  }, [id, refresh, turn]);

  // Time away from the page: the server applies the rule and may end the chat.
  useAwayWatch(phase === "ready" && !ended, (ms) => {
    void fetch(`/api/interviews/${id}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "away", ms: Math.round(ms) }),
      keepalive: true,
    })
      .then((r) => r.json() as Promise<{ switch?: SwitchResult }>)
      .then((r) => {
        const sw = r.switch;
        if (!sw) return;
        setSwitches({ count: sw.count, allowed: sw.allowed });
        if (sw.notice) {
          stick.current = true;
          setMessages((m) => [...m, { id: localId(), role: "notice", text: sw.notice!, createdAt: nowIso() }]);
        }
        if (sw.cancelled) {
          setEnded(true);
          setEndedReason("tab_switching");
          setDraft(null);
        }
      })
      .catch(() => {});
  });

  // Keep the newest message in view unless the candidate scrolled up to reread.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, draft, error, ended]);

  // Hand focus back to the reply box when it's their turn (desktop; phones keep the keyboard closed until tapped).
  useEffect(() => {
    if (!busy && !ended && phase === "ready" && window.matchMedia("(hover: hover)").matches) inputRef.current?.focus();
  }, [busy, ended, phase]);

  function send() {
    const text = input.trim();
    if (!text || busy || ended) return;
    setInput("");
    void turn(text);
  }

  function blockPaste(e: { preventDefault: () => void }) {
    e.preventDefault();
    setPasteNote(true);
    void fetch(`/api/interviews/${id}/events`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "paste" }) }).catch(() => {});
    window.setTimeout(() => setPasteNote(false), 3500);
  }

  function jumpToLatest() {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setUnseen(false);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: calm ? "auto" : "smooth" });
  }

  if (phase === "missing") {
    return (
      <Shell switches={null} progress={null} ended={false}>
        <div className="m-auto max-w-md px-6 py-16">
          <h1 className="display text-[2.5rem] text-ink">We couldn’t find this chat</h1>
          <p className="mt-4 text-muted">The link may be incomplete. You can start again from the beginning.</p>
          <Link href="/" className="btn btn--primary btn--lg mt-8">
            Go to the start
          </Link>
        </div>
      </Shell>
    );
  }

  return (
    <Shell switches={phase === "ready" ? switches : null} progress={phase === "ready" ? progress : null} ended={ended}>
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            if (stick.current) setUnseen(false);
          }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div role="log" aria-live="polite" aria-label="Chat with Grade's AI assistant" className="chatlog">
            <MessageList messages={messages} draft={draft} />
            {error && !busy && !ended && (
              <div role="alert" className="arrive notice-row" data-level="error">
                <span className="flex-1">{error}</span>
                <Button size="sm" variant="secondary" onClick={() => void turn(null)}>
                  Try again
                </Button>
              </div>
            )}
            {ended && <EndCard reason={endedReason} firstName={progress.firstName} />}
          </div>
        </div>
        {unseen && !ended && <JumpToLatest onClick={jumpToLatest} />}
      </div>

      {!ended && phase === "ready" && (
        <Composer value={input} onChange={setInput} onSend={send} busy={busy} pasteNote={pasteNote} onBlockPaste={blockPaste} inputRef={inputRef} />
      )}
    </Shell>
  );
}

type Switches = { count: number; allowed: number };

const GOOD_TO_KNOW = [
  "There are no right or wrong answers.",
  "Simple English is perfect. Write the way you’d talk.",
  "Not sure about something? Just say so.",
] as const;

function Shell({ switches, progress, ended, children }: { switches: Switches | null; progress: Progress | null; ended: boolean; children: React.ReactNode }) {
  const count = progress?.topicCount ?? 0;
  return (
    <div className="loom h-dvh min-h-0! overflow-hidden" data-theme="loom">
      <header className="shrink-0 border-b-2 border-ink">
        <div className="flex h-16 items-center justify-between gap-3 px-5 sm:px-10">
          <Wordmark suffix="AI assistant" />
          {switches && (
            <div className="lg:hidden">
              <SwitchMeter count={switches.count} allowed={switches.allowed} />
            </div>
          )}
        </div>
        {progress && count > 0 && (
          <div className="border-t border-rule bg-paper-2 px-5 py-2.5 sm:px-10">
            <ProgressMeter count={count} index={progress.topicIndex} ended={ended} />
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {progress && (
          <aside className="hidden w-[20rem] shrink-0 flex-col justify-between overflow-y-auto border-r border-rule bg-paper-2 px-8 py-10 lg:flex" aria-label="About this chat">
            <div>
              <p className="display text-[2.25rem] text-ink">{progress.firstName ? `Hello, ${progress.firstName}` : "Hello"}</p>
              <p className="mt-3 text-muted">A short, relaxed chat. Our team reads every one.</p>
              {/* Neutral reassurance only: never what each part of the chat is about or what we look for. */}
              <h2 className="label mb-2 mt-10">Good to know</h2>
              <ul className="rows">
                {GOOD_TO_KNOW.map((line, i) => (
                  <li key={line}>
                    <span className="rows__n">{i + 1}</span>
                    <span className="text-ink-2">{line}</span>
                  </li>
                ))}
              </ul>
            </div>
            {switches && (
              <div className="mt-10 border-t border-rule pt-4">
                <SwitchMeter count={switches.count} allowed={switches.allowed} showRule />
              </div>
            )}
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}
