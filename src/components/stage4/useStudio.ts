"use client";

import { useCallback, useEffect, useState } from "react";
import { STUDIO_MAX_DRAFTS } from "@/lib/stage4/studio-shared";

export type StudioDraftView = { draftId: string; n: number; imageUrl: string };
type Listed = { drafts: StudioDraftView[]; remaining: number };

/** Shared by /s4 and /s4b: loads existing drafts, designs new ones, tracks the selected draft. Styling lives in each UI. */
export function useStudio(sessionId: string, active: boolean) {
  const [drafts, setDrafts] = useState<StudioDraftView[]>([]);
  const [remaining, setRemaining] = useState(STUDIO_MAX_DRAFTS);
  const [selected, setSelected] = useState(0);
  const [designing, setDesigning] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active) return;
    let live = true;
    void fetch(`/api/s4/sessions/${sessionId}/studio`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Listed>) : null))
      .then((d) => {
        if (!live || !d) return;
        setDrafts(d.drafts);
        setRemaining(d.remaining);
        setSelected(Math.max(0, d.drafts.length - 1));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [sessionId, active]);

  /** Designs a new draft (the first, or a change to the latest). Resolves true on success. */
  const design = useCallback(
    async (prompt: string): Promise<boolean> => {
      if (designing) return false;
      setDesigning(true);
      setError("");
      try {
        const res = await fetch(`/api/s4/sessions/${sessionId}/studio`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt }),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<StudioDraftView & { remaining: number; error: string }>;
        if (!res.ok || !data.draftId || !data.imageUrl || !data.n) {
          setError(data.error ?? "That did not work, try again.");
          return false;
        }
        const d: StudioDraftView = { draftId: data.draftId, n: data.n, imageUrl: data.imageUrl };
        setDrafts((x) => [...x, d]);
        setSelected(drafts.length);
        setRemaining(data.remaining ?? 0);
        return true;
      } catch {
        setError("Looks like the connection dropped, try again.");
        return false;
      } finally {
        setDesigning(false);
      }
    },
    [sessionId, designing, drafts.length],
  );

  return { drafts, remaining, selected, setSelected, designing, error, setError, design, current: drafts[selected] as StudioDraftView | undefined };
}

export type StudioSubmitResult = { ok: boolean; status: number; data: { bubbles?: { text: string; speaker: string }[]; ended?: boolean; hiccup?: boolean; error?: string } };

/** POSTs the chosen draft; the chat component reveals the bot's reply exactly like after an upload. */
export async function submitStudioDraft(sessionId: string, draftId: string): Promise<StudioSubmitResult> {
  const res = await fetch(`/api/s4/sessions/${sessionId}/studio/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ draftId }),
  });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => ({}))) as StudioSubmitResult["data"] };
}
