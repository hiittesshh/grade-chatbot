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

export type Stage2Decision = "shortlisted" | "maybe" | "rejected" | null;
export type Stage2Candidate = {
  key: string;
  name: string;
  email: string;
  rank: number | null;
  total: number | null;
  max: number;
  eligible: boolean;
  decision: Stage2Decision;
  summary: string;
  flags: string[];
  link: string;
};

export type Stage2ListResult = { ok: true; candidates: Stage2Candidate[] } | { ok: false; reason: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const DECISIONS = ["shortlisted", "maybe", "rejected"];

/** Validates the /api/candidates reply. Rows that aren't objects are dropped, odd fields get safe defaults, a wrong shape gives null. */
export function parseStage2Candidates(data: unknown): Stage2Candidate[] | null {
  const list = (data as { candidates?: unknown } | null)?.candidates;
  if (!Array.isArray(list)) return null;
  const out: Stage2Candidate[] = [];
  for (const r of list) {
    if (typeof r !== "object" || r === null) continue;
    const o = r as Record<string, unknown>;
    out.push({
      key: str(o.key),
      name: str(o.name) || str(o.email) || "Unnamed",
      email: str(o.email),
      rank: typeof o.rank === "number" ? o.rank : null,
      total: typeof o.total === "number" ? o.total : null,
      max: typeof o.max === "number" ? o.max : 100,
      eligible: o.eligible === true,
      decision: DECISIONS.includes(o.decision as string) ? (o.decision as Stage2Decision) : null,
      summary: str(o.summary),
      flags: Array.isArray(o.flags) ? o.flags.filter((f): f is string => typeof f === "string") : [],
      link: str(o.link),
    });
  }
  return out;
}

/** Server-to-server call to Stage 2's /api/candidates. Never throws. */
export async function listStage2Candidates(q = "", timeoutMs = 5000): Promise<Stage2ListResult> {
  try {
    const res = await fetch(`${stage2Url()}/api/candidates?q=${encodeURIComponent(q)}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, reason: `Stage 2 answered ${res.status}` };
    const candidates = parseStage2Candidates(await res.json());
    return candidates ? { ok: true, candidates } : { ok: false, reason: "Unexpected reply from Stage 2" };
  } catch {
    return { ok: false, reason: "Stage 2 isn't reachable" };
  }
}
