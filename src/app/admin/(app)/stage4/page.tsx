import Link from "next/link";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { listRows } from "@/lib/stage4/admin-view";
import { ScoreBadge } from "@/components/stage4-score/ScoreCard";
import { latestDoneBySession } from "@/lib/stage4/score-store";
import { personHref } from "@/lib/people-href";
import { cx, fmtDateTime, relTime } from "@/components/admin/util";

export const metadata = { title: "Stage 4 chats · Grade HR" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const POST_LABEL = { studio: "Studio", uploaded: "Uploaded", none: "None yet" } as const;

function href(p: { status?: string; q?: string }) {
  const u = new URLSearchParams();
  if (p.status) u.set("status", p.status);
  if (p.q) u.set("q", p.q);
  const s = u.toString();
  return s ? `/admin/stage4?${s}` : "/admin/stage4";
}

export default async function Stage4ListPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireSession();
  const sp = await searchParams;
  const sParam = first(sp.status);
  const status = sParam === "in_progress" || sParam === "finished" ? sParam : "";
  const q = first(sp.q).trim().slice(0, 100);
  const all = listRows();
  const rows = listRows({ q, status });
  const scores = latestDoneBySession();
  const filtered = Boolean(q || status);
  const tabs = [
    { key: "", label: "All", n: all.length },
    { key: "in_progress", label: "In progress", n: all.filter((r) => !r.finished).length },
    { key: "finished", label: "Finished", n: all.filter((r) => r.finished).length },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Stage 4 chats</h1>
        <p className="m-0 text-[15px] text-ink-2">
          {filtered ? `${rows.length} of ${all.length}` : all.length} session{all.length === 1 ? "" : "s"}
        </p>
      </div>

      <div className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-[9px] bg-[#E7E9E5] p-[3px]" role="group" aria-label="Filter by status">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href({ status: t.key, q })}
            aria-current={status === t.key ? "true" : undefined}
            className={cx(
              "rounded-[7px] px-3 py-1.5 text-sm font-medium transition-colors",
              status === t.key ? "bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,43,.08)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {t.label} <span className="tabular-nums text-ink-3">{t.n}</span>
          </Link>
        ))}
      </div>

      <form method="get" action="/admin/stage4" className="flex flex-wrap items-center gap-2">
        {status && <input type="hidden" name="status" value={status} />}
        <input type="search" name="q" defaultValue={q} placeholder="Search by name or email" aria-label="Search by name or email" className="field h-9 min-w-[220px] flex-1 py-0 sm:max-w-sm" />
        <button type="submit" className="btn btn--primary btn--sm">Search</button>
        {q && <Link href={href({ status })} className="btn btn--quiet btn--sm">Clear</Link>}
      </form>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-ink">{all.length === 0 ? "No Stage 4 chats yet" : "No chats match"}</p>
            <p className="mt-1 text-sm text-ink-2">{all.length === 0 ? "They show up here as soon as a candidate starts." : "Try clearing the search or the filter."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="border-b border-line text-xs text-ink-3">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Candidate</th>
                  <th scope="col" className="px-3 py-3 font-medium">Started</th>
                  <th scope="col" className="px-3 py-3 font-medium">Last activity</th>
                  <th scope="col" className="px-3 py-3 font-medium">Step</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium">Post</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Replies</th>
                  <th scope="col" className="px-3 py-3 font-medium">Score</th>
                  <th scope="col" className="px-5 py-3 font-medium">Variants</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} className="relative transition-colors hover:bg-sunken">
                    <td className="px-5 py-3.5">
                      <Link href={`/admin/stage4/${r.id}`} className="font-medium text-ink after:absolute after:inset-0 after:content-['']">{r.name}</Link>
                      <div className="mt-0.5 text-xs text-ink-3"><Link href={personHref(r.email)} className="relative z-10 hover:underline">{r.email}</Link></div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-ink-2">{fmtDateTime(r.startedAt)}</td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-ink-2" title={fmtDateTime(r.lastActivityAt)}>{relTime(r.lastActivityAt)}</td>
                    <td className="px-3 py-3.5 text-ink">{r.stepLabel}</td>
                    <td className="px-3 py-3.5">
                      <span className={cx("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", r.finished ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn")}>
                        {r.finished ? "Finished" : "In progress"}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 text-ink-2">{POST_LABEL[r.post]}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-ink">{r.candidateMessages}</td>
                    <td className="px-3 py-3.5">
                      {scores.get(r.id)?.scorecard ? (
                        <ScoreBadge overall={scores.get(r.id)!.scorecard!.overall} recommendation={scores.get(r.id)!.scorecard!.recommendation} />
                      ) : (
                        <span className="text-xs text-ink-3">Not scored</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-ink-3">{r.variants}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
