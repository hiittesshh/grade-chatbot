import "server-only";
import { stage2Url } from "@/lib/stage2-proxy";

export type Stage2Summary = {
  found: boolean;
  key: string | null;
  name: string | null;
  email: string | null;
  total: number | null;
  max: number;
  parts: { label: string; score: number; max: number }[];
  summary: string | null;
  flags: string[];
  decision: "shortlisted" | "maybe" | "rejected" | null;
  emailed_at: string | null;
  link: string | null;
};

export type Stage2Result = { ok: true; data: Stage2Summary } | { ok: false; reason: string };

/** Server-to-server call to Stage 2's /api/summary. Never throws; a short timeout keeps pages snappy when Stage 2 is down. */
export async function getStage2Summary(email: string, timeoutMs = 3000): Promise<Stage2Result> {
  try {
    const res = await fetch(`${stage2Url()}/api/summary?email=${encodeURIComponent(email)}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, reason: `Stage 2 answered ${res.status}` };
    const data = (await res.json()) as Stage2Summary;
    if (typeof data !== "object" || data === null || typeof data.found !== "boolean") return { ok: false, reason: "Unexpected reply from Stage 2" };
    return { ok: true, data: { ...data, parts: data.parts ?? [], flags: data.flags ?? [] } };
  } catch {
    return { ok: false, reason: "Stage 2 isn't reachable" };
  }
}
