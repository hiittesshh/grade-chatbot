"use client";

import { useLayoutEffect, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { MAX_MESSAGE_CHARS } from "@/lib/validation";
import { Spinner } from "@/components/ui";

const MAX_HEIGHT = 240; // px, about seven lines; beyond this the box scrolls

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  pasteNote: boolean;
  onBlockPaste: (e: { preventDefault: () => void; type: string; clipboardData?: DataTransfer | null }) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** The open question asks for a link: say that switching tabs and pasting links are fine. */
  linksOpen?: boolean;
};

export function Composer({ value, onChange, onSend, busy, pasteNote, onBlockPaste, inputRef, linksOpen = false }: Props) {
  // Grow with the text up to MAX_HEIGHT.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight + 2 > MAX_HEIGHT ? "auto" : "hidden";
  }, [value, inputRef]);

  const empty = !value.trim();
  const state = busy ? "sending" : empty ? "disabled" : "ready";
  const nearLimit = value.length >= MAX_MESSAGE_CHARS * 0.8;
  const atLimit = value.length >= MAX_MESSAGE_CHARS;

  function submit(e: FormEvent) {
    e.preventDefault();
    onSend();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover)").matches) {
      e.preventDefault();
      onSend();
    }
  }

  return (
    <form onSubmit={submit} className="composer">
      <div className="composer__inner">
        {pasteNote && (
          <p role="status" className="composer__paste arrive">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M3.6 12.4 12.4 3.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            {linksOpen ? "Only links can be pasted here. Please type the rest in your own words." : "Pasting is turned off. Please type your answer in your own words."}
          </p>
        )}
        {linksOpen && !pasteNote && (
          <p role="status" className="composer__links arrive" data-links-open>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 0 0 3.7 3.7l.8-.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            You can switch tabs to find your links and paste them here. It won&rsquo;t count as leaving.
          </p>
        )}
        <label htmlFor="reply" className="sr-only">
          Your answer
        </label>
        <textarea
          id="reply"
          ref={inputRef}
          rows={1}
          value={value}
          maxLength={MAX_MESSAGE_CHARS}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onBlockPaste}
          onDrop={onBlockPaste}
          placeholder={busy ? "Grade is replying…" : "Type your answer"}
          autoComplete="off"
          spellCheck
          className="composer__input"
        />
        <div className="composer__meta">
          <span className="composer__hint">Press Enter to send, Shift + Enter for a new line</span>
          {nearLimit && (
            <span className="composer__count" data-at-limit={atLimit || undefined} role="status">
              {value.length} / {MAX_MESSAGE_CHARS}
            </span>
          )}
          <button type="submit" disabled={busy || empty} aria-label="Send" aria-busy={busy || undefined} data-state={state} className="composer__send">
            {busy ? <Spinner /> : <span aria-hidden>Send</span>}
            {!busy && (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
