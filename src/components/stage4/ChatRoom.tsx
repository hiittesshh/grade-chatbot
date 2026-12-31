"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { GradeMark } from "@/components/chat/GradeLogo";
import { MAX_PROMPT_CHARS, type ImageKind } from "@/lib/stage4/post-step";
import { speakerInfo } from "@/lib/stage4/speakers";
import { displayText } from "@/lib/stage4/studio-shared";
import { PostSide, RoleSide } from "./ChatSides";
import { Composer } from "./Composer";
import { ImageStep, PromptStep } from "./PostCard";
import { TimeLeft } from "./TimeLeft";
import { useCountdown } from "./useCountdown";
import "./stage4.css";

type Msg = { id: string; role: "bot" | "candidate"; text: string; time: string; speaker?: string; imageUrl?: string };
type Bub = { text: string; speaker: string };
/** Which half of the post card is open; null when it is not time for it, or both are in. */
type PostStage = "image" | "prompt" | null;
type Phase = "loading" | "ready" | "missing";
type Sent = { bubbles?: Bub[]; ended?: boolean; hiccup?: boolean; error?: string; code?: string; imageUrl?: string; messageId?: string };

const HICCUP: Bub = { text: "Looks like my network hiccuped, could you send that again?", speaker: "assistant" };
const hhmm = (d: Date | string) => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const typingDelay = (text: string) => Math.min(500 + 18 * text.length, 1600);

let seq = 0;
const localId = () => `local-${Date.now()}-${seq++}`;

function Ticks() {
  return (
    <svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-label="Sent">
      <path d="M1 5.5 3.8 8.3 9 2" />
      <path d="M6.2 7.6 7 8.3 12.2 2" />
    </svg>
  );
}

function Avatar({ speakerId }: { speakerId: string }) {
  const sp = speakerInfo(speakerId);
  return (
    <span className="grid size-7 flex-none place-items-center rounded-full text-xs font-semibold text-white" style={{ background: sp.color }} aria-hidden>
      {sp.id === "assistant" ? <GradeMark size={16} /> : sp.initial}
    </span>
  );
}

/** `first`: the first message in a row from the same person. Only that one gets the tail, name and avatar. */
function Bubble({ m, first }: { m: Msg; first: boolean }) {
  const mine = m.role === "candidate";
  const sp = speakerInfo(m.speaker);
  const named = !mine && sp.id !== "assistant";
  return (
    <div className="wa-row" data-mine={mine || undefined} data-first={first || undefined}>
      {named && <span className="wa-face">{first && <Avatar speakerId={sp.id} />}</span>}
      <div className="wa-bub">
        {named && first && (
          <span className="mb-0.5 block text-sm font-semibold" style={{ color: sp.color }}>
            {sp.name}
          </span>
        )}
        {m.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.imageUrl} alt="Image you shared" className="mb-1 max-h-72 w-full rounded-md object-cover" />
        )}
        {m.text}
        <span className="wa-time">
          {m.time}
          {mine && <Ticks />}
        </span>
      </div>
    </div>
  );
}

function TypingDots({ speakerId }: { speakerId: string }) {
  const named = speakerId !== "assistant";
  return (
    <div className="wa-row" data-first aria-hidden>
      {named && <span className="wa-face"><Avatar speakerId={speakerId} /></span>}
      <div className="wa-bub flex gap-1" style={{ padding: "0.8rem 0.9rem" }}>
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-bounce rounded-full bg-[#8696a0] motion-reduce:animate-none" style={{ animationDelay: `${i * 140}ms` }} />
        ))}
      </div>
    </div>
  );
}

export function ChatRoom({ id }: { id: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [typing, setTyping] = useState(false);
  const [typingSpeaker, setTypingSpeaker] = useState("assistant");
  const [replying, setReplying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [postStage, setPostStage] = useState<PostStage>(null);
  const [myPost, setMyPost] = useState<string | undefined>();
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const secondsLeft = useCountdown(ended ? null : remainingMs);
  const timeUp = secondsLeft === 0;
  const listRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch(`/api/s4/sessions/${id}`, { cache: "no-store" }).catch(() => null);
      if (!live) return;
      if (!res || !res.ok) return setPhase("missing");
      const data = (await res.json()) as { ended: boolean; remainingMs: number | null; postStage: PostStage; postId: string | null; messages: (Omit<Msg, "time"> & { createdAt: string })[] };
      setMessages(data.messages.map((m) => ({ id: m.id, role: m.role, text: displayText(m.text), speaker: m.speaker, imageUrl: m.imageUrl, time: hhmm(m.createdAt) })));
      setPostStage(data.postStage);
      setMyPost(data.messages.find((m) => m.id === data.postId)?.imageUrl);
      setEnded(data.ended);
      setRemainingMs(data.remainingMs);
      setPhase("ready");
    })();
    return () => {
      live = false;
    };
  }, [id]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, typing, replying, postStage]);

  const reveal = useCallback(async (bubbles: Bub[]) => {
    for (let i = 0; i < bubbles.length; i++) {
      setTypingSpeaker(bubbles[i].speaker);
      setTyping(true);
      await sleep(typingDelay(bubbles[i].text));
      setTyping(false);
      setMessages((m) => [...m, { id: localId(), role: "bot", text: bubbles[i].text, speaker: bubbles[i].speaker, time: hhmm(new Date()) }]);
      if (i < bubbles.length - 1) await sleep(250);
    }
  }, []);

  const refreshStep = useCallback(async () => {
    const res = await fetch(`/api/s4/sessions/${id}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { postStage: PostStage; postId: string | null; messages: { id: string; imageUrl?: string }[] };
    setPostStage(data.postStage);
    setMyPost(data.messages.find((m) => m.id === data.postId)?.imageUrl);
  }, [id]);

  const making = phase === "ready" && postStage !== null && !ended && !timeUp;

  // Time is up: wait for any reply on its way, then show the goodbye. The server checks its own clock.
  useEffect(() => {
    if (!timeUp || replying || ended) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const finish = async () => {
      const res = await fetch(`/api/s4/sessions/${id}/finish`, { method: "POST" }).catch(() => null);
      const data = res?.ok ? ((await res.json().catch(() => null)) as { ended: boolean; remainingMs?: number | null; bubbles?: Bub[] } | null) : null;
      if (!live) return;
      if (!data) retry = setTimeout(finish, 2000);
      else if (!data.ended) setRemainingMs(Math.max(1, data.remainingMs ?? 1));
      else {
        setFile(null);
        if (data.bubbles?.length) setMessages((m) => [...m, ...data.bubbles!.map((b) => ({ id: localId(), role: "bot" as const, text: b.text, speaker: b.speaker, time: hhmm(new Date()) }))]);
        setEnded(true);
      }
    };
    void finish();
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [timeUp, replying, ended, id]);

  /** Sends one message. Returns false when nothing was stored, so the sender can give the text and picture back. */
  const deliver = useCallback(async (text: string, sentFile: File | null, kind?: ImageKind): Promise<boolean> => {
    if ((!text && !sentFile) || busy.current || ended) return false;
    busy.current = true;
    setReplying(true);
    const imageUrl = sentFile ? URL.createObjectURL(sentFile) : undefined;
    const mine: Msg = { id: localId(), role: "candidate", text, time: hhmm(new Date()), imageUrl };
    setMessages((m) => [...m, mine]);
    setTypingSpeaker("assistant");
    setTyping(true);
    const takeBack = () => setMessages((m) => m.filter((x) => x.id !== mine.id));
    try {
      let res: Response;
      if (sentFile) {
        const form = new FormData();
        form.set("text", text);
        form.set("image", sentFile);
        if (kind) form.set("kind", kind);
        res = await fetch(`/api/s4/sessions/${id}/messages`, { method: "POST", body: form });
      } else {
        res = await fetch(`/api/s4/sessions/${id}/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text }),
        });
      }
      const data = (await res.json().catch(() => ({}))) as Sent;
      setTyping(false);
      if (!res.ok || !data.bubbles) {
        takeBack();
        if (data.code === "time_up") return false; // the timer shows the goodbye
        if (res.status === 409) setEnded(true);
        const msg = res.status === 415 || res.status === 413 ? data.error : res.status === 409 ? "This chat has ended, thanks!" : undefined;
        await reveal([msg ? { text: msg, speaker: "assistant" } : HICCUP]);
        return false;
      }
      if (data.hiccup) takeBack(); // server stored nothing: give the message back so they can resend it
      await reveal(data.bubbles);
      if (!data.hiccup) await refreshStep();
      if (data.ended) setEnded(true);
      return !data.hiccup;
    } catch {
      takeBack();
      setTyping(false);
      await reveal([HICCUP]);
      return false;
    } finally {
      busy.current = false;
      setReplying(false);
      setTyping(false);
    }
  }, [ended, id, reveal, refreshStep]);

  const send = useCallback(async () => {
    const text = draft.trim();
    const sentFile = file;
    if ((!text && !sentFile) || busy.current) return;
    setDraft("");
    setFile(null);
    if (await deliver(text, sentFile)) return;
    setDraft(text);
    setFile(sentFile);
  }, [draft, file, deliver]);

  if (phase === "missing") {
    return (
      <main className="portal grid min-h-dvh place-items-center px-4 text-center">
        <p>
          We couldn&apos;t find this chat. <Link className="underline" href="/s4">Start a new one</Link>
        </p>
      </main>
    );
  }

  return (
    <div className="portal chatroom">
      <RoleSide />
      <main className="chatroom__panel">
      <header className="chatroom__head">
        <span className="grid size-9 flex-none place-items-center rounded-full bg-white/10" aria-hidden>
          <GradeMark size={20} />
        </span>
        <div className="leading-tight">
          <h1>Grade Capital</h1>
          <p>{typing ? "typing\u2026" : ended ? "Hiring assistant" : "Hiring assistant, online"}</p>
        </div>
        {secondsLeft !== null && <TimeLeft sec={secondsLeft} />}
      </header>

      <div ref={listRef} className="wa-list flex-1 overflow-y-auto px-3 py-4">
        <div className="mb-3 flex justify-center">
          <span className="wa-day">Today</span>
        </div>
        <div role="log" aria-live="polite" aria-label="Chat messages" className="flex flex-col gap-0.5">
          {messages.map((m, i) => {
            const p = messages[i - 1];
            return <Bubble key={m.id} m={m} first={!p || p.role !== m.role || p.speaker !== m.speaker} />;
          })}
          {typing && <TypingDots speakerId={typingSpeaker} />}
        </div>
        {making && (
          // Hidden, not removed, while a reply is on its way: if it fails, what they pasted is still there.
          <div hidden={replying || typing}>
            {postStage === "image" ? <ImageStep onSend={deliver} /> : <PromptStep onSend={deliver} />}
          </div>
        )}
        {phase === "loading" && <p className="py-6 text-center text-sm text-muted">Loading&hellip;</p>}
      </div>

      {ended ? (
        <div className="border-t border-rule bg-paper-2 px-4 py-4 text-center text-sm text-ink-2" role="status">
          Chat ended, thanks!
        </div>
      ) : (
        <Composer value={draft} onChange={setDraft} onSend={send} disabled={replying || typing || timeUp || phase !== "ready"} file={file} onFile={setFile} maxLength={making ? MAX_PROMPT_CHARS : undefined} />
      )}
      </main>
      <PostSide imageUrl={myPost} making={making} over={ended} />
    </div>
  );
}
