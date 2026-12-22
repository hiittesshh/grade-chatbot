"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { GradeMark } from "@/components/chat/GradeLogo";
import { speakerInfo } from "@/lib/stage4/speakers";
import { displayText } from "@/lib/stage4/studio-shared";
import { Composer } from "./Composer";
import { StudioCard } from "./StudioCard";
import { submitStudioDraft, useStudio } from "./useStudio";

type Msg = { id: string; role: "bot" | "candidate"; text: string; time: string; speaker?: string; imageUrl?: string };
type Bub = { text: string; speaker: string };
type Phase = "loading" | "ready" | "missing";
type Sent = { bubbles?: Bub[]; ended?: boolean; hiccup?: boolean; error?: string; imageUrl?: string; messageId?: string };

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

function Bubble({ m }: { m: Msg }) {
  const mine = m.role === "candidate";
  const sp = speakerInfo(m.speaker);
  const named = !mine && sp.id !== "assistant";
  return (
    <div className={`flex items-end gap-1.5 ${mine ? "justify-end" : "justify-start"}`}>
      {named && <Avatar speakerId={sp.id} />}
      <div
        className={`max-w-[78%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-md leading-snug text-ink shadow-card ${
          mine ? "rounded-br-sm bg-accent-soft" : "rounded-bl-sm border border-rule bg-paper"
        }`}
      >
        {named && (
          <span className="mb-0.5 block text-xs font-semibold" style={{ color: sp.color }}>
            {sp.name}
          </span>
        )}
        {m.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.imageUrl} alt="Image you shared" className="mb-1 max-h-72 w-full rounded-xl object-cover" />
        )}
        {m.text}
        <span className="float-right ml-3 mt-1.5 inline-flex items-center gap-1 text-xs text-muted">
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
    <div className="flex items-end justify-start gap-1.5" aria-hidden>
      {named && <Avatar speakerId={speakerId} />}
      <div className="flex gap-1 rounded-2xl rounded-bl-sm border border-rule bg-paper px-3.5 py-3 shadow-card">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted motion-reduce:animate-none" style={{ animationDelay: `${i * 140}ms` }} />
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
  const [stepId, setStepId] = useState("welcome");
  const [studioOff, setStudioOff] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch(`/api/s4/sessions/${id}`, { cache: "no-store" }).catch(() => null);
      if (!live) return;
      if (!res || !res.ok) return setPhase("missing");
      const data = (await res.json()) as { ended: boolean; messages: (Omit<Msg, "time"> & { createdAt: string; stepId?: string })[] };
      setMessages(data.messages.map((m) => ({ id: m.id, role: m.role, text: displayText(m.text), speaker: m.speaker, imageUrl: m.imageUrl, time: hhmm(m.createdAt) })));
      const lastBot = [...data.messages].reverse().find((m) => m.role === "bot" && m.stepId);
      if (lastBot?.stepId) setStepId(lastBot.stepId);
      setEnded(data.ended);
      setPhase("ready");
    })();
    return () => {
      live = false;
    };
  }, [id]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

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
    const data = (await res.json()) as { messages: { role: string; stepId?: string }[] };
    const lastBot = [...data.messages].reverse().find((m) => m.role === "bot" && m.stepId);
    if (lastBot?.stepId) setStepId(lastBot.stepId);
  }, [id]);

  const hasImage = messages.some((m) => m.role === "candidate" && m.imageUrl);
  const studioOn = phase === "ready" && stepId === "make_post" && !hasImage && !ended && !studioOff;
  const studio = useStudio(id, studioOn);

  /** "Use this one": the draft goes in as the candidate's post, the same way an upload does. */
  const sendStudio = useCallback(async (d: { draftId: string; imageUrl: string }) => {
    if (busy.current || ended) return;
    busy.current = true;
    setReplying(true);
    const mine: Msg = { id: localId(), role: "candidate", text: "Made this in the studio.", time: hhmm(new Date()), imageUrl: d.imageUrl };
    setMessages((m) => [...m, mine]);
    setTypingSpeaker("assistant");
    setTyping(true);
    const takeBack = () => setMessages((m) => m.filter((x) => x.id !== mine.id));
    try {
      const { ok, status, data } = await submitStudioDraft(id, d.draftId);
      setTyping(false);
      if (!ok || !data.bubbles) {
        takeBack();
        if (status === 409) setEnded(true);
        await reveal([data.error && status !== 409 ? { text: data.error, speaker: "assistant" } : HICCUP]);
        return;
      }
      if (data.hiccup) takeBack();
      await reveal(data.bubbles);
      if (!data.hiccup) void refreshStep();
      if (data.ended) setEnded(true);
    } catch {
      takeBack();
      setTyping(false);
      await reveal([HICCUP]);
    } finally {
      busy.current = false;
      setReplying(false);
      setTyping(false);
    }
  }, [ended, id, reveal, refreshStep]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if ((!text && !file) || busy.current || ended) return;
    busy.current = true;
    setReplying(true);
    const sentFile = file;
    const mine: Msg = { id: localId(), role: "candidate", text, time: hhmm(new Date()), imageUrl: sentFile ? URL.createObjectURL(sentFile) : undefined };
    setMessages((m) => [...m, mine]);
    setDraft("");
    setFile(null);
    setTypingSpeaker("assistant");
    setTyping(true);
    const takeBack = () => {
      setMessages((m) => m.filter((x) => x.id !== mine.id));
      setDraft(text);
      setFile(sentFile);
    };
    try {
      let res: Response;
      if (sentFile) {
        const form = new FormData();
        form.set("text", text);
        form.set("image", sentFile);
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
        if (res.status === 409) setEnded(true);
        const msg = res.status === 415 || res.status === 413 ? data.error : res.status === 409 ? "This chat has ended, thanks!" : undefined;
        await reveal([msg ? { text: msg, speaker: "assistant" } : HICCUP]);
        return;
      }
      if (data.hiccup) takeBack(); // server stored nothing: give the message back so they can resend it
      await reveal(data.bubbles);
      if (!data.hiccup) void refreshStep();
      if (data.ended) setEnded(true);
    } catch {
      takeBack();
      setTyping(false);
      await reveal([HICCUP]);
    } finally {
      busy.current = false;
      setReplying(false);
      setTyping(false);
    }
  }, [draft, file, ended, id, reveal, refreshStep]);

  if (phase === "missing") {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center text-ink-2">
        <p>
          We couldn&apos;t find this chat. <Link className="underline" href="/s4">Start a new one</Link>
        </p>
      </main>
    );
  }

  return (
    <div className="mx-auto flex h-dvh w-full max-w-xl flex-col border-x border-rule bg-paper-3">
      <header className="flex items-center gap-3 border-b border-rule bg-paper px-4 py-2.5">
        <span className="grid size-10 flex-none place-items-center rounded-full bg-[#1b1b1e]" aria-hidden>
          <GradeMark size={24} />
        </span>
        <div className="leading-tight">
          <h1 className="text-md font-semibold text-ink">Grade Capital</h1>
          <p className="text-xs text-muted">{typing ? "typing\u2026" : "online"}</p>
        </div>
        <Link href={`/s4b/${id}`} className="ml-auto text-xs text-muted underline focus-visible:outline-2 focus-visible:outline-focus">
          Switch to new view
        </Link>
      </header>

      <div ref={listRef} className="flex-1 overflow-y-auto px-3 py-4">
        <div className="mb-3 flex justify-center">
          <span className="rounded-pill bg-paper px-3 py-1 text-xs text-muted shadow-card">Today</span>
        </div>
        <div role="log" aria-live="polite" aria-label="Chat messages" className="flex flex-col gap-1.5">
          {messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          {typing && <TypingDots speakerId={typingSpeaker} />}
        </div>
        {studioOn && !typing && (
          <StudioCard studio={studio} disabled={replying} onUse={(d) => void sendStudio(d)} onUpload={() => setStudioOff(true)} />
        )}
        {phase === "ready" && stepId === "make_post" && !hasImage && !ended && studioOff && (
          <p className="mt-3 text-center">
            <button type="button" className="text-xs text-muted underline" onClick={() => setStudioOff(false)}>Build it in the studio instead</button>
          </p>
        )}
        {phase === "loading" && <p className="py-6 text-center text-sm text-muted">Loading&hellip;</p>}
      </div>

      {ended ? (
        <div className="border-t border-rule bg-paper-2 px-4 py-4 text-center text-sm text-ink-2" role="status">
          Chat ended, thanks!
        </div>
      ) : (
        <Composer value={draft} onChange={setDraft} onSend={send} disabled={replying || typing || phase !== "ready"} file={file} onFile={setFile} />
      )}
    </div>
  );
}
