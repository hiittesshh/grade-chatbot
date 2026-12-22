"use client";

import { useLayoutEffect, useRef, type ChangeEvent, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { MAX_MESSAGE_CHARS, SCREENSHOT_ACCEPT, SCREENSHOT_MAX_BYTES } from "@/lib/validation";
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
  /** The open question asks for a screenshot: offer an image upload. */
  screenshotOpen?: boolean;
  /** Sends the picked screenshot, with whatever is typed in the box. */
  onSendImage?: (file: File) => void;
  /** A picked file that isn't an image under the size limit. */
  onBadImage?: () => void;
};

export function Composer({ value, onChange, onSend, busy, pasteNote, onBlockPaste, inputRef, linksOpen = false, screenshotOpen = false, onSendImage, onBadImage }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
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

  function pickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file can be picked again after an error
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size === 0 || file.size > SCREENSHOT_MAX_BYTES) {
      onBadImage?.();
      return;
    }
    onSendImage?.(file);
  }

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
            {screenshotOpen ? (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                <rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="6" cy="6.5" r="1.2" fill="currentColor" />
                <path d="m3 12 3.5-3.5 2.5 2.5 1.5-1.5L13 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 0 0 3.7 3.7l.8-.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            )}
            {screenshotOpen
              ? "Feel free to switch apps to take the screenshot, then add it here."
              : "Feel free to switch tabs to find your links, then paste them here."}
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
          {screenshotOpen && onSendImage ? (
            <>
              <input ref={fileRef} type="file" accept={SCREENSHOT_ACCEPT} onChange={pickImage} className="sr-only" tabIndex={-1} aria-hidden />
              <button type="button" className="composer__attach" disabled={busy} onClick={() => fileRef.current?.click()}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                  <rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <circle cx="6" cy="6.5" r="1.2" fill="currentColor" />
                  <path d="m3 12 3.5-3.5 2.5 2.5 1.5-1.5L13 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
                Add screenshot
              </button>
            </>
          ) : (
            <span className="composer__hint">Press Enter to send, Shift + Enter for a new line</span>
          )}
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
