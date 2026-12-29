"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { speakerInfo } from "@/lib/stage4/speakers";
import { displayText } from "@/lib/stage4/studio-shared";
import { submitStudioDraft, useStudio } from "@/components/stage4/useStudio";
import { StudioCardB } from "./StudioCardB";
import { TopBar } from "./Parts";

type Msg = { id: string; role: "bot" | "candidate"; text: string; time: string; speaker?: string; imageUrl?: string };
type Bub = { text: string; speaker: string };
type Phase = "loading" | "ready" | "missing";
type Sent = { bubbles?: Bub[]; ended?: boolean; hiccup?: boolean; error?: string };

const ACCEPT = ["image/png", "image/jpeg", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;
const HICCUP: Bub = { text: "Looks like my network hiccuped, could you send that again?", speaker: "assistant" };
const hhmm = (d: Date | string) => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const typingDelay = (text: string) => Math.min(500 + 18 * text.length, 1600);
let seq = 0;
const localId = () => `local-${Date.now()}-${seq++}`;

/** Soft tones from the dashboard palette: Compliance amber, Founder pine, Follower brick, role-play personas neutral. */
const TONE: Record<string, string> = { compliance: "amber", founder: "pine", follower: "brick" };

function Ticks() {
  return (
    <svg width="15" height="9" viewBox="0 0 16 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-label="Sent">
      <path d="M1 5.5 3.8 8.3 9 2" />
      <path d="M6.2 7.6 7 8.3 12.2 2" />
    </svg>
  );
}

function Bubble({ m, first }: { m: Msg; first: boolean }) {
  const mine = m.role === "candidate";
  const sp = speakerInfo(m.speaker);
  return (
    <div className="b-row" data-mine={mine || undefined} data-first={first || undefined}>
      {!mine && first && (
        sp.id === "assistant" ? (
          <p className="b-who">Grade</p>
        ) : (
          <p className="b-who">
            <span className="b-chip" data-t={TONE[sp.id]}>{sp.name}</span>
          </p>
        )
      )}
      <div className="b-bub">
        {m.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="b-img" src={m.imageUrl} alt="Image you shared" />
        )}
        {m.text}
        <span className="b-time">
          {m.time}
          {mine && <Ticks />}
        </span>
      </div>
    </div>
  );
}

function Composer({ value, onChange, onSend, disabled, file, onFile }: {
  value: string; onChange: (v: string) => void; onSend: () => void; disabled: boolean; file: File | null; onFile: (f: File | null) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // +2 for the borders; without it the box is always slightly too short and shows a scrollbar.
    el.style.height = `${Math.min(el.scrollHeight + 2, 140)}px`;
    el.style.overflowY = el.scrollHeight + 2 > 140 ? "auto" : "hidden";
  }, [value]);
  useEffect(() => { if (!disabled) ref.current?.focus(); }, [disabled]);

  const canSend = !disabled && (value.trim().length > 0 || !!file);
  function pick(f: File | undefined) {
    if (!f) return;
    if (!ACCEPT.includes(f.type)) return setFileError("Please attach a PNG, JPEG or WebP image.");
    if (f.size > MAX_BYTES) return setFileError("That image is over 8 MB.");
    setFileError("");
    onFile(f);
  }
  return (
    <form className="b-composer" onSubmit={(e) => { e.preventDefault(); if (canSend) onSend(); }}>
      {(preview || fileError) && (
        <div className="b-preview">
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Attached image preview" />
          )}
          {file && <button type="button" className="b-link" onClick={() => onFile(null)}>Remove</button>}
          {fileError && <span role="alert" className="b-bad">{fileError}</span>}
        </div>
      )}
      <input ref={picker} type="file" accept={ACCEPT.join(",")} className="b-sr" tabIndex={-1} aria-hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" className="b-attach" disabled={disabled} aria-label="Attach an image" onClick={() => picker.current?.click()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7L10 17.4a1.7 1.7 0 0 1-2.4-2.4L15 7.6" />
        </svg>
      </button>
      <label htmlFor="b-composer" className="b-sr">Type a message</label>
      <textarea
        id="b-composer" ref={ref} rows={1} value={value} maxLength={1500} disabled={disabled} placeholder="Type a message"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (canSend) onSend(); }
        }}
      />
      <button type="submit" className="b-btn b-btn-primary" disabled={!canSend}>Send</button>
    </form>
  );
}

export function ChatRoomB({ id }: { id: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [name, setName] = useState("");
  const [stepId, setStepId] = useState("welcome");
  const [typing, setTyping] = useState(false);
  const [replying, setReplying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [studioOff, setStudioOff] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch(`/api/s4/sessions/${id}`, { cache: "no-store" }).catch(() => null);
      if (!live) return;
      if (!res || !res.ok) return setPhase("missing");
      const data = (await res.json()) as { name: string; ended: boolean; messages: (Omit<Msg, "time"> & { createdAt: string; stepId?: string })[] };
      setMessages(data.messages.map((m) => ({ id: m.id, role: m.role, text: displayText(m.text), speaker: m.speaker, imageUrl: m.imageUrl, time: hhmm(m.createdAt) })));
      const lastBot = [...data.messages].reverse().find((m) => m.role === "bot" && m.stepId);
      if (lastBot?.stepId) setStepId(lastBot.stepId);
      setName(data.name);
      setEnded(data.ended);
      setPhase("ready");
    })();
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, typing, ended]);

  const reveal = useCallback(async (bubbles: Bub[]) => {
    for (let i = 0; i < bubbles.length; i++) {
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
        res = await fetch(`/api/s4/sessions/${id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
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
  }, [draft, file, ended, id, reveal, refreshStep]);

  if (phase === "missing") {
    return (
      <>
        <TopBar />
        <main className="b-wrap">
          <div className="b-card">
            <h2 className="b-card-h">We couldn&apos;t find this chat</h2>
            <p style={{ margin: 0, color: "var(--ink-2)" }}>
              <Link href="/s4b">Start a new one</Link>
            </p>
          </div>
        </main>
      </>
    );
  }

  const first = name.trim().split(/\s+/)[0];
  const switchLink = (
    <Link className="b-link" href={`/s4/${id}`}>Switch to classic view</Link>
  );

  return (
    <div className="b-chat" style={{ display: "flex", flexDirection: "column" }}>
      <TopBar />
      <div ref={listRef} className="b-scroll">
        <div className="b-col">
          <p className="b-day">Today</p>
          <div role="log" aria-live="polite" aria-label="Chat messages" className="b-log">
            {messages.map((m, i) => {
              const p = messages[i - 1];
              return <Bubble key={m.id} m={m} first={!p || p.role !== m.role || p.speaker !== m.speaker} />;
            })}
            {typing && (
              <div className="b-row" data-first aria-hidden>
                <span className="b-typing"><i /><i /><i /></span>
              </div>
            )}
          </div>
          {studioOn && !typing && (
            <StudioCardB studio={studio} disabled={replying} onUse={(d) => void sendStudio(d)} onUpload={() => setStudioOff(true)} />
          )}
          {phase === "ready" && stepId === "make_post" && !hasImage && !ended && studioOff && (
            <p style={{ textAlign: "center", margin: "10px 0 0" }}>
              <button type="button" className="b-link" onClick={() => setStudioOff(false)}>Build it in the studio instead</button>
            </p>
          )}
          {phase === "loading" && <p className="b-day">Loading&hellip;</p>}
          {ended && (
            <section className="b-end" aria-labelledby="b-end-h">
              <div className="b-card">
                <span className="b-tick" aria-hidden>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5 10 17.5 19 7.5" /></svg>
                </span>
                <h2 id="b-end-h">That&apos;s everything, thank you{first ? `, ${first}` : ""}.</h2>
                <p>Thanks for sharing how you think. You can close this page now.</p>
                <h3 className="b-card-h" style={{ borderTop: "1px solid var(--line)", paddingTop: 16, marginBottom: 10 }}>What happens next</h3>
                <ol className="b-next" style={{ border: 0, padding: 0 }}>
                  <li>Our team reads your chat and your post.</li>
                  <li>We reply to you by email.</li>
                  <li>If you&apos;re invited to the next round, we&apos;ll talk about your post and your ideas.</li>
                </ol>
              </div>
              <p style={{ textAlign: "center", margin: "14px 0 6px" }}>{switchLink}</p>
            </section>
          )}
        </div>
      </div>
      {!ended && (
        <div className="b-dock">
          <Composer value={draft} onChange={setDraft} onSend={send} disabled={replying || typing || phase !== "ready"} file={file} onFile={setFile} />
          <div className="b-foot">
            <span className="b-hint">Enter to send, Shift+Enter for a new line</span>
            {switchLink}
          </div>
        </div>
      )}
    </div>
  );
}
