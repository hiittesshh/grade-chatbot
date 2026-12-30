"use client";

import { useState } from "react";
import { STUDIO_MAX_PROMPT } from "@/lib/stage4/studio-shared";
import type { useStudio } from "./useStudio";

type Studio = ReturnType<typeof useStudio>;

/** A plain white card in the chat, in the same ink and small radii as the rest of /s4. */
export function StudioCard({ studio, disabled, onUse, onUpload }: { studio: Studio; disabled: boolean; onUse: (d: { draftId: string; imageUrl: string }) => void; onUpload: () => void }) {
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
    <section aria-label="Post studio" className="mt-3 rounded-lg border border-[#dedfdc] bg-white p-4">
      <p className="text-md font-semibold text-ink">{first ? "Describe your post" : `Draft ${current?.n ?? drafts.length} of ${drafts.length + remaining}`}</p>
      {first && <p className="mt-0.5 text-sm text-ink-2">Write the headline, the text, the picture and the colours you want. I design only what you write, nothing extra. It takes up to 30 seconds.</p>}

      {current && (
        <div className="mt-2">
          <div className={`relative overflow-hidden rounded-md border border-rule bg-paper-3 ${designing ? "opacity-50" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={current.imageUrl} alt={`Draft ${current.n} of your post`} className="mx-auto block max-h-[60dvh] w-auto max-w-full" />
          </div>
          {drafts.length > 1 && (
            <div className="mt-2 flex gap-1.5" role="group" aria-label="Your drafts">
              {drafts.map((d, i) => (
                <button key={d.draftId} type="button" onClick={() => studio.setSelected(i)} aria-pressed={i === studio.selected} aria-label={`Show draft ${d.n}`}
                  className={`size-8 rounded-md border text-xs font-semibold ${i === studio.selected ? "border-ink bg-ink text-paper" : "border-rule text-ink-2"}`}>
                  {d.n}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {designing && <p className="mt-2 text-sm text-ink-2" role="status">Designing&hellip; this can take up to 30 seconds.</p>}
      {error && !designing && <p className="mt-2 text-sm text-error" role="alert">{error}</p>}

      {(first || remaining > 0) && (
        <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <label htmlFor="s4-studio" className="sr-only">{first ? "Describe your post" : "What should change?"}</label>
          <textarea id="s4-studio" rows={2} value={text} maxLength={STUDIO_MAX_PROMPT} disabled={locked} onChange={(e) => setText(e.target.value)}
            placeholder={first ? "e.g. SIP vs FD, a big 12% number, dark green" : "e.g. make the 6% bigger"}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-md border border-rule bg-paper px-3 py-2 text-md leading-5 text-ink placeholder:text-muted focus:border-ink focus:outline-none disabled:opacity-60" />
          <button type="submit" disabled={!canSend} className="h-10 flex-none rounded-md bg-[#1b1b1e] px-4 text-sm font-semibold text-white hover:bg-[#35353a] disabled:opacity-40">
            {first ? "Design it" : "Change it"}
          </button>
        </form>
      )}
      {!first && remaining === 0 && <p className="mt-2 text-sm text-ink-2">That was your last draft. Pick the one you like.</p>}
      {!first && remaining > 0 && <p className="mt-1 text-xs text-muted">{remaining} {remaining === 1 ? "change" : "changes"} left</p>}

      <div className="mt-3 flex items-center justify-between gap-3">
        {current ? (
          <button type="button" disabled={locked} onClick={() => onUse(current)} className="h-10 rounded-md bg-ink px-5 text-sm font-semibold text-paper disabled:opacity-40">
            Use this one
          </button>
        ) : <span />}
        <button type="button" disabled={locked} onClick={onUpload} className="text-xs text-muted underline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-40">
          or upload your own
        </button>
      </div>
    </section>
  );
}
