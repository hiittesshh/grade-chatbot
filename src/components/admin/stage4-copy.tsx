"use client";

import { useState } from "react";

/** Copies the plain-text transcript, or opens the browser print dialog. */
export function CopyTranscript({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex gap-2 print:hidden">
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setDone(true);
            setTimeout(() => setDone(false), 2000);
          } catch {}
        }}
      >
        {done ? "Copied" : "Copy transcript"}
      </button>
      <button type="button" className="btn btn--secondary btn--sm" onClick={() => window.print()}>
        Print
      </button>
    </div>
  );
}
