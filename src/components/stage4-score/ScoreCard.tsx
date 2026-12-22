"use client";

import { useEffect, useState } from "react";
import {
  DIMENSION_LABELS,
  RECOMMENDATION_LABELS,
  RED_FLAG_LABELS,
  WEIGHTS,
  type DimensionKey,
  type DimensionScore,
  type Recommendation,
  type Scorecard,
  type Strength,
} from "@/lib/stage4/scorecard";

/** Shape of GET/POST /api/admin/stage4/[id]/score. */
export type ScoreRecordView = {
  version: number;
  createdAt: string;
  provider: string;
  status: "pending" | "done" | "failed";
  error: string | null;
  scorecard: Scorecard | null;
};
export type ScoreSnapshot = { latest: ScoreRecordView | null; lastDone: ScoreRecordView | null };

const PINE = "#0F5C4C";
const AMBER = "#85580A";
const BRICK = "#9A3A30";
const SERIF = { fontFamily: "var(--font-newsreader), Georgia, 'Times New Roman', serif" } as const;

const REC_STYLE: Record<Recommendation, { bg: string; fg: string }> = {
  strong_yes: { bg: PINE, fg: "#ffffff" },
  yes: { bg: "#E4EFEA", fg: "#0F5C4C" },
  maybe: { bg: "#F6EDDA", fg: AMBER },
  no: { bg: "#F5E6E3", fg: BRICK },
};

const STRENGTH_LABEL: Record<Strength, string> = { strong: "Strong evidence", some: "Some evidence", thin: "Thin evidence" };
const STRENGTH_STYLE: Record<Strength, { bg: string; fg: string }> = {
  strong: { bg: "#E4EFEA", fg: PINE },
  some: { bg: "#ECEEEB", fg: "#56616B" },
  thin: { bg: "#F6EDDA", fg: AMBER },
};

const fmt = (n: number | null) => (n === null ? "n/a" : Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Recommendation chip. */
export function RecommendationChip({ recommendation }: { recommendation: Recommendation | null }) {
  if (!recommendation) return <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: "#ECEEEB", color: "#68727B" }}>Not scored</span>;
  const s = REC_STYLE[recommendation];
  return (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: s.bg, color: s.fg }}>
      {RECOMMENDATION_LABELS[recommendation]}
    </span>
  );
}

/** Small overall + recommendation badge for the list page. Pass the newest finished scorecard (or nothing). */
export function ScoreBadge({ overall, recommendation, status }: { overall: number | null | undefined; recommendation: Recommendation | null | undefined; status?: "pending" | "failed" | "done" | null }) {
  if (status === "pending") return <span className="text-xs" style={{ color: AMBER }}>Scoring...</span>;
  if ((overall === null || overall === undefined) && !recommendation) {
    return <span className="text-xs" style={{ color: status === "failed" ? BRICK : "#68727B" }}>{status === "failed" ? "Score failed" : "Not scored"}</span>;
  }
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-base font-semibold tabular-nums" style={{ ...SERIF, color: "#17212B" }}>{fmt(overall ?? null)}</span>
      <RecommendationChip recommendation={recommendation ?? null} />
    </span>
  );
}

function Bar({ value }: { value: number | null }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "#E9ECE8" }} role="img" aria-label={value === null ? "not scored" : `${fmt(value)} out of 10`}>
      {value !== null && <div className="h-full rounded-full" style={{ width: `${Math.max(2, value * 10)}%`, background: value < 4 ? BRICK : value < 6 ? AMBER : PINE }} />}
    </div>
  );
}

function Dimension({ k, d }: { k: DimensionKey; d: DimensionScore }) {
  const st = STRENGTH_STYLE[d.strength];
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold" style={{ color: "#17212B" }}>
          {DIMENSION_LABELS[k]} <span className="font-normal" style={{ color: "#68727B" }}>({Math.round(WEIGHTS[k] * 100)}%)</span>
        </h3>
        <span className="text-xl font-semibold tabular-nums" style={{ ...SERIF, color: d.score === null ? "#68727B" : "#17212B" }}>{d.score === null ? "Not reached" : `${fmt(d.score)}/10`}</span>
      </div>
      <Bar value={d.score} />
      {d.reached && (
        <>
          <div>
            <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: st.bg, color: st.fg }}>{STRENGTH_LABEL[d.strength]}</span>
          </div>
          <p className="text-sm leading-relaxed" style={{ color: "#56616B" }}>{d.rationale}</p>
          {d.evidence.length > 0 ? (
            <ul className="space-y-1.5">
              {d.evidence.map((e, i) => (
                <li key={i} className="border-l-2 pl-3 text-sm italic" style={{ borderColor: PINE, color: "#17212B" }}>&ldquo;{e.quote}&rdquo;</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs" style={{ color: AMBER }}>No quote could be checked against the chat.</p>
          )}
        </>
      )}
      {!d.reached && <p className="text-sm" style={{ color: "#68727B" }}>{d.rationale}</p>}
    </section>
  );
}

function Mini({ label, score, note, weight }: { label: string; score: number | null; note: string; weight?: string }) {
  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold" style={{ color: "#17212B" }}>{label} {weight && <span className="font-normal" style={{ color: "#68727B" }}>({weight})</span>}</h3>
        <span className="text-lg font-semibold tabular-nums" style={{ ...SERIF, color: score === null ? "#68727B" : "#17212B" }}>{score === null ? "n/a" : `${fmt(score)}/10`}</span>
      </div>
      <Bar value={score} />
      <p className="text-sm leading-relaxed" style={{ color: "#56616B" }}>{note}</p>
    </section>
  );
}

function Body({ c, version, createdAt, provider }: { c: Scorecard; version: number; createdAt: string; provider: string }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-baseline gap-1">
          <span className="text-6xl font-medium leading-none tabular-nums" style={{ ...SERIF, color: "#17212B" }}>{fmt(c.overall)}</span>
          <span className="text-lg" style={{ color: "#68727B" }}>/10</span>
        </div>
        <div className="space-y-1">
          <div className="text-lg"><RecommendationChip recommendation={c.recommendation} /></div>
          <p className="text-xs" style={{ color: "#68727B" }}>{c.meta.finished ? "Finished chat" : "Chat not finished"}</p>
        </div>
      </div>
      {c.summary && <p className="text-base" style={{ color: "#17212B" }}>{c.summary}</p>}
      {c.recommendationNotes.length > 0 && (
        <ul className="space-y-1 text-sm" style={{ color: AMBER }}>
          {c.recommendationNotes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      {c.redFlags.length > 0 && (
        <div className="rounded-lg border p-3" style={{ borderColor: "#E2BDB6", background: "#F5E6E3" }}>
          <h3 className="mb-1.5 text-sm font-semibold" style={{ color: BRICK }}>Red flags</h3>
          <ul className="space-y-2 text-sm" style={{ color: "#17212B" }}>
            {c.redFlags.map((f, i) => (
              <li key={i}>
                <span className="font-semibold" style={{ color: BRICK }}>{RED_FLAG_LABELS[f.kind]}.</span> {f.detail}
                {f.quote && <span className="mt-0.5 block italic" style={{ color: "#56616B" }}>&ldquo;{f.quote}&rdquo;</span>}
                {!f.verified && <span className="ml-1 text-xs" style={{ color: AMBER }}>(no matching quote, unverified)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="space-y-6 border-t pt-5" style={{ borderColor: "#E3E6E2" }}>
        {(["aiNativeness", "finance", "objections"] as const).map((k) => <Dimension key={k} k={k} d={c[k]} />)}
        <Mini label="Post" score={c.post.score} note={c.post.note} weight={`${Math.round(WEIGHTS.post * 100)}%`} />
        <Mini label="Communication" score={c.communication.score} note={c.communication.note} />
      </div>
      <p className="text-xs" style={{ color: "#68727B" }}>
        Score v{version} &middot; {new Date(createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} &middot; {provider}
        {c.meta.droppedEvidence > 0 && ` · ${c.meta.droppedEvidence} unverifiable quote${c.meta.droppedEvidence === 1 ? "" : "s"} dropped`}
      </p>
    </div>
  );
}

const POLL_MS = 3000;
const POLL_MAX_MS = 5 * 60 * 1000;

/** The HR scorecard for one Stage 4 chat. Fetches itself; pass `initial` to avoid a flash when the server already has it. */
export function ScoreCard({ sessionId, initial }: { sessionId: string; initial?: ScoreSnapshot | null }) {
  const [snap, setSnap] = useState<ScoreSnapshot | null>(initial ?? null);
  const [loading, setLoading] = useState(!initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0); // bumping it restarts the polling loop
  const base = `/api/admin/stage4/${encodeURIComponent(sessionId)}/score`;

  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const tick = async () => {
      try {
        const r = await fetch(base, { cache: "no-store" });
        if (!r.ok) throw new Error(r.status === 401 ? "Sign in again to see the score." : "Could not load the score.");
        const s = (await r.json()) as ScoreSnapshot;
        if (stop) return;
        setSnap(s);
        setMsg(null);
        setLoading(false);
        if (s.latest?.status === "pending") {
          if (Date.now() - started < POLL_MAX_MS) t = setTimeout(tick, POLL_MS);
          else setMsg("Still scoring. Reload in a minute.");
        }
      } catch (e) {
        if (stop) return;
        setMsg(e instanceof Error ? e.message : "Could not load the score.");
        setLoading(false);
      }
    };
    void tick();
    return () => {
      stop = true;
      if (t) clearTimeout(t);
    };
  }, [base, round]);

  async function rescore() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(base, { method: "POST" });
      const body = (await r.json().catch(() => ({}))) as Partial<ScoreSnapshot> & { error?: string };
      if (body.latest !== undefined) setSnap({ latest: body.latest ?? null, lastDone: body.lastDone ?? null });
      if (!r.ok && r.status !== 409) setMsg(body.error ?? "Could not start scoring.");
      else setRound((n) => n + 1);
    } catch {
      setMsg("Could not start scoring.");
    } finally {
      setBusy(false);
    }
  }

  const latest = snap?.latest ?? null;
  const pending = latest?.status === "pending";
  const shown = snap?.lastDone?.scorecard ? snap.lastDone : null;

  return (
    <section className="rounded-xl border bg-white p-5 sm:p-6" style={{ borderColor: "#E3E6E2", color: "#17212B" }} aria-busy={pending}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold" style={SERIF}>AI score</h2>
        <button type="button" className="btn btn--secondary btn--sm" onClick={rescore} disabled={busy || pending}>
          {pending ? "Scoring..." : shown || latest ? "Re-score" : "Score now"}
        </button>
      </header>

      {msg && <p role="alert" className="mb-3 text-sm" style={{ color: BRICK }}>{msg}</p>}
      {loading && <p className="text-sm" style={{ color: "#68727B" }}>Loading...</p>}

      {!loading && !latest && <p className="text-sm" style={{ color: "#68727B" }}>Not scored yet. It runs by itself when a chat ends; use Score now to run it for a chat that is still open.</p>}

      {pending && (
        <p className="mb-4 rounded-lg px-3 py-2 text-sm" style={{ background: "#F6EDDA", color: AMBER }}>
          {shown ? "Re-scoring. The previous score is shown below until the new one is ready." : "Scoring this chat. It usually takes a minute or two."}
        </p>
      )}
      {latest?.status === "failed" && (
        <p className="mb-4 rounded-lg px-3 py-2 text-sm" style={{ background: "#F5E6E3", color: BRICK }}>
          Scoring failed{latest.error ? `: ${latest.error}` : ""}. {shown ? "The previous score is shown below." : "Try Re-score."}
        </p>
      )}

      {shown?.scorecard && <Body c={shown.scorecard} version={shown.version} createdAt={shown.createdAt} provider={shown.provider} />}
    </section>
  );
}
