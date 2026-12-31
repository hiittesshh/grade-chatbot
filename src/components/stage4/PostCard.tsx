"use client";

import { useRef, useState } from "react";
import { MAX_PROMPT_CHARS, type ImageKind } from "@/lib/stage4/post-step";
import { ACCEPT, fileProblem, usePreview } from "./image-file";

type Send = (text: string, file: File, kind: ImageKind) => Promise<boolean>;

function PickIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />
    </svg>
  );
}

/** A picture slot: an empty box to click or drop on, then the chosen picture with a way to change it. */
function Picker({ file, onFile, onError, title, hint }: { file: File | null; onFile: (f: File) => void; onError: (e: string) => void; title: string; hint: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const preview = usePreview(file);
  const pick = (f: File | undefined) => {
    if (!f) return;
    const problem = fileProblem(f);
    onError(problem);
    if (!problem) onFile(f);
  };
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT.join(",")} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button
        type="button"
        className="postcard__pick"
        data-over={over || undefined}
        data-filled={!!preview || undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
      >
        {preview ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="" />
            <span><b>{file?.name}</b><small>Choose a different one</small></span>
          </>
        ) : (
          <>
            <PickIcon />
            <span><b>{title}</b><small>{hint}</small></span>
          </>
        )}
      </button>
    </>
  );
}

/** First half: the post they made in their own tool. */
export function ImageStep({ onSend }: { onSend: Send }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  return (
    <section aria-label="Upload your post" className="postcard">
      <h3>Upload your post</h3>
      <p>Make it in any AI tool you like, then add the image here. Keep your prompt open, you&rsquo;ll share it next.</p>
      <Picker file={file} onFile={setFile} onError={setError} title="Choose your image" hint="PNG, JPEG or WebP, up to 8 MB" />
      {error && <p role="alert" className="postcard__err">{error}</p>}
      <button type="button" className="postcard__send" disabled={!file} onClick={() => file && void onSend("", file, "post")}>Send post</button>
    </section>
  );
}

/** Second half: the prompt behind it, as text and as a screenshot. Both are needed. */
export function PromptStep({ onSend }: { onSend: Send }) {
  const [text, setText] = useState("");
  const [shot, setShot] = useState<File | null>(null);
  const [error, setError] = useState("");
  const replace = useRef<HTMLInputElement>(null);

  function submit() {
    if (!text.trim()) return setError("Paste the prompt you used.");
    if (!shot) return setError("Add a screenshot of the prompt in your tool.");
    setError("");
    void onSend(text.trim(), shot, "prompt");
  }

  return (
    <section aria-label="Share your prompt" className="postcard">
      <h3>Share the prompt you used</h3>
      <p>If you used more than one, add the main one.</p>
      <label htmlFor="s4-prompt">Prompt</label>
      <textarea
        id="s4-prompt"
        rows={4}
        value={text}
        maxLength={MAX_PROMPT_CHARS}
        placeholder="Paste it exactly as you wrote it"
        onChange={(e) => { setText(e.target.value); setError(""); }}
        onPaste={(e) => {
          const f = e.clipboardData.files[0];
          if (!f) return; // normal text
          e.preventDefault();
          const problem = fileProblem(f);
          setError(problem);
          if (!problem) setShot(f);
        }}
      />
      <span className="postcard__label">Screenshot</span>
      <Picker file={shot} onFile={setShot} onError={setError} title="Add a screenshot" hint="Showing the prompt in the tool you used" />
      {error && <p role="alert" className="postcard__err">{error}</p>}
      <div className="postcard__foot">
        <button type="button" className="postcard__send" onClick={submit}>Send prompt</button>
        <button type="button" className="postcard__link" onClick={() => replace.current?.click()}>Replace post image</button>
        <input ref={replace} type="file" accept={ACCEPT.join(",")} className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const problem = fileProblem(f);
            setError(problem);
            if (!problem) void onSend("", f, "post");
          }} />
      </div>
    </section>
  );
}
