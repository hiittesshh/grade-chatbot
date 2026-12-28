"use client";

import { useState } from "react";
import { STUDIO_MAX_PROMPT } from "@/lib/stage4/studio-shared";
import type { useStudio } from "@/components/stage4/useStudio";

type Studio = ReturnType<typeof useStudio>;

/** /s4b look: white card on the stone canvas, pine actions, serif title. Styles live in s4b.css (.b-studio*). */
export function StudioCardB({ studio, disabled, onUse, onUpload }: { studio: Studio; disabled: boolean; onUse: (d: { draftId: string; imageUrl: string }) => void; onUpload: () => void }) {
  const [text, setText] = useState("");
  const { drafts, current, designing, remaining, error } = studio;
  const first = drafts.length === 0;
  const locked = disabled || designing;
  const canSend = !locked && text.trim().length > 0 && (first || remaining > 0);

  async function go() {
    if (!canSend) return;
    if (await studio.design(text.trim())) setText("");
  }

  return (
    <section className="b-card b-studio" aria-label="Post studio">
      <h2 className="b-studio-h">{first ? "Describe your post" : `Draft ${current?.n ?? drafts.length}`}</h2>
      {first ? (
        <p className="b-studio-sub">Write the headline, the text, the picture and the colours you want. We design only what you write, nothing extra. It takes up to 30 seconds.</p>
      ) : (
        <p className="b-studio-sub">{remaining > 0 ? `${remaining} ${remaining === 1 ? "change" : "changes"} left.` : "That was your last draft. Pick the one you like."}</p>
      )}

      {current && (
        <div className="b-studio-view" data-busy={designing || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={current.imageUrl} alt={`Draft ${current.n} of your post`} />
          {designing && <span className="b-studio-spin" aria-hidden />}
        </div>
      )}
      {drafts.length > 1 && (
        <div className="b-studio-dots" role="group" aria-label="Your drafts">
          {drafts.map((d, i) => (
            <button key={d.draftId} type="button" onClick={() => studio.setSelected(i)} aria-pressed={i === studio.selected} aria-label={`Show draft ${d.n}`}>{d.n}</button>
          ))}
        </div>
      )}

      {designing && <p className="b-studio-note" role="status">Designing&hellip; this can take up to 30 seconds.</p>}
      {error && !designing && <p className="b-studio-note b-bad" role="alert">{error}</p>}

      {(first || remaining > 0) && (
        <form className="b-studio-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <label htmlFor="b-studio" className="b-sr">{first ? "Describe your post" : "What should change?"}</label>
          <textarea id="b-studio" rows={2} value={text} maxLength={STUDIO_MAX_PROMPT} disabled={locked} onChange={(e) => setText(e.target.value)}
            placeholder={first ? "e.g. SIP vs FD, a big 12% number, dark green" : "e.g. make the 6% bigger"}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
          <button type="submit" className={first ? "b-btn b-btn-primary" : "b-btn"} disabled={!canSend}>{first ? "Design it" : "Change it"}</button>
        </form>
      )}

      <div className="b-studio-foot">
        {current ? <button type="button" className="b-btn b-btn-primary" disabled={locked} onClick={() => onUse(current)}>Use this one</button> : <span />}
        <button type="button" className="b-link" disabled={locked} onClick={onUpload}>or upload your own</button>
      </div>
    </section>
  );
}
