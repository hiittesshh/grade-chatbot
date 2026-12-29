"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const ACCEPT = ["image/png", "image/jpeg", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  file,
  onFile,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
  file: File | null;
  onFile: (f: File | null) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!ACCEPT.includes(f.type)) return setFileError("Please attach a PNG, JPEG or WebP image.");
    if (f.size > MAX_BYTES) return setFileError("That image is over 8 MB.");
    setFileError("");
    onFile(f);
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // +2 for the borders; without it the box is always slightly too short and shows a scrollbar.
    el.style.height = `${Math.min(el.scrollHeight + 2, 140)}px`;
    el.style.overflowY = el.scrollHeight + 2 > 140 ? "auto" : "hidden";
  }, [value]);

  // Hand focus back once the bot has finished typing.
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled]);

  const canSend = !disabled && (value.trim().length > 0 || !!file);

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-rule bg-paper-2 px-3 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
    >
      {(preview || fileError) && (
        <div className="flex w-full items-center gap-2 text-sm text-ink-2">
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Attached image preview" className="size-12 rounded-field border border-rule object-cover" />
          )}
          {file && (
            <button type="button" onClick={() => onFile(null)} className="underline focus-visible:outline-2 focus-visible:outline-focus">
              Remove
            </button>
          )}
          {fileError && <span role="alert" className="text-error">{fileError}</span>}
        </div>
      )}
      <input ref={picker} type="file" accept={ACCEPT.join(",")} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button
        type="button"
        disabled={disabled}
        aria-label="Attach an image"
        onClick={() => picker.current?.click()}
        className="grid size-10 flex-none place-items-center rounded-full text-ink-2 hover:bg-paper-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-40"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7L10 17.4a1.7 1.7 0 0 1-2.4-2.4L15 7.6" />
        </svg>
      </button>
      <label htmlFor="s4-composer" className="sr-only">
        Type a message
      </label>
      <textarea
        id="s4-composer"
        ref={ref}
        rows={1}
        value={value}
        maxLength={1500}
        disabled={disabled}
        placeholder="Type a message"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        className="max-h-36 min-h-10 flex-1 resize-none rounded-[20px] border border-rule bg-paper px-4 py-2.5 text-md leading-5 text-ink placeholder:text-muted focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/30 disabled:opacity-60"
      />
      <button
        type="submit"
        disabled={!canSend}
        aria-label="Send"
        className="grid size-10 flex-none place-items-center rounded-full bg-accent text-accent-ink transition-opacity hover:bg-accent-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-40"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d="M3.4 20.4 21 12 3.4 3.6 3.3 10l12 2-12 2z" />
        </svg>
      </button>
    </form>
  );
}
