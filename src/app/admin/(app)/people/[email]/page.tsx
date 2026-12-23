import Link from "next/link";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { getPerson } from "@/lib/people";
import { StatusBadge, FlagChip } from "@/components/admin/bits";
import { ScoreBadge } from "@/components/stage4-score/ScoreCard";
import { cx, fmtDateTime } from "@/components/admin/util";

export const metadata = { title: "Candidate · Grade HR" };
export const dynamic = "force-dynamic";

const DECISION = { shortlisted: "Shortlisted", maybe: "Maybe", rejected: "Rejected" } as const;

export default async function PersonPage({ params }: { params: Promise<{ email: string }> }) {
  await requireSession();
  const { email: raw } = await params;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {}
  const p = await getPerson(decoded.slice(0, 200));
  const s2 = p.stage2.ok ? p.stage2.data : null;
  const name = p.stage1?.fullName ?? s2?.name ?? p.stage4[0]?.session.name ?? p.email;

  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm text-ink-2 hover:text-ink">&larr; All candidates</Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{name}</h1>
        <p className="text-sm text-ink-2">{p.email}</p>
      </div>

      {p.empty && (
        <Card className="px-6 py-14 text-center">
          <p className="text-base font-semibold text-ink">Nothing found for this email</p>
          <p className="mt-1 text-sm text-ink-2">They aren&rsquo;t in Stage 1, Stage 2 or Stage 4 yet. Check the spelling, or search the Candidates list.</p>
        </Card>
      )}

      {!p.empty && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Stage 1 &middot; Screening chat</h2>
            {p.stage1 ? (
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-ink">{p.stage1.fullName}</span>
                  <StatusBadge status={p.stage1.status} />
                </div>
                <Link href={`/admin/candidates/${p.stage1.id}`} className="inline-block font-medium text-brand hover:underline">Open the full candidate page</Link>
              </div>
            ) : (
              <p className="mt-3 text-sm text-ink-3">Not in Stage 1.</p>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Stage 2 &middot; Social score</h2>
            {!s2 ? (
              <p className="mt-3 text-sm text-ink-3">Stage 2 unavailable. {p.stage2.ok ? "" : p.stage2.reason + "."}</p>
            ) : !s2.found ? (
              <p className="mt-3 text-sm text-ink-3">Not in Stage 2.</p>
            ) : (
              <div className="mt-3 space-y-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-3">
                  <span className="text-3xl font-semibold tabular-nums text-ink">{s2.total === null ? "–" : Math.round(s2.total)}</span>
                  <span className="text-ink-3">/ {s2.max}</span>
                  {s2.decision && <span className={cx("rounded-full px-2.5 py-0.5 text-xs font-medium", s2.decision === "shortlisted" ? "bg-ok-soft text-ok" : s2.decision === "rejected" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}>{DECISION[s2.decision]}</span>}
                </div>
                {s2.parts.length > 0 && (
                  <ul className="space-y-1.5">
                    {s2.parts.map((part) => (
                      <li key={part.label}>
                        <div className="flex justify-between text-xs text-ink-2"><span>{part.label}</span><span className="tabular-nums">{part.score} / {part.max}</span></div>
                        <div className="mt-0.5 h-2 w-full overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${part.label}: ${part.score} of ${part.max}`}>
                          <div className="h-full rounded-full bg-brand" style={{ width: `${part.max > 0 ? Math.min(100, Math.max(2, (part.score / part.max) * 100)) : 0}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {s2.summary && <blockquote className="border-l-2 border-line pl-3 text-ink-2">&ldquo;{s2.summary}&rdquo;</blockquote>}
                {s2.flags.length > 0 && <div className="flex flex-wrap gap-1">{s2.flags.map((f) => <FlagChip key={f}>{f}</FlagChip>)}</div>}
                <p className="text-xs text-ink-3">{s2.emailed_at ? `Emailed ${fmtDateTime(s2.emailed_at)}` : "Not emailed yet"}</p>
                {s2.link && <a href={s2.link} className="inline-block font-medium text-brand hover:underline">Open on the Stage 2 board</a>}
              </div>
            )}
          </Card>

          <Card className="p-5 lg:col-span-2">
            <h2 className="text-base font-semibold text-ink">Stage 4 &middot; Assessment chats</h2>
            {p.stage4.length === 0 ? (
              <p className="mt-3 text-sm text-ink-3">No Stage 4 chats for this email.</p>
            ) : (
              <ul className="mt-3 divide-y divide-line text-sm">
                {p.stage4.map((r) => (
                  <li key={r.session.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div>
                      <Link href={`/admin/stage4/${r.session.id}`} className="font-medium text-ink hover:underline">{r.session.name}</Link>
                      <div className="text-xs text-ink-3">Started {fmtDateTime(r.session.createdAt)} &middot; {r.finished ? "Finished" : `In progress (${r.step})`}</div>
                    </div>
                    <ScoreBadge overall={r.score?.scorecard?.overall} recommendation={r.score?.scorecard?.recommendation} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
