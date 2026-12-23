import Link from "next/link";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { listStage2Candidates, type Stage2Candidate } from "@/lib/stage2-client";
import { filterStage2, parseChip, STAGE2_CHIPS, stage4Rows, type Stage2Chip } from "@/lib/candidates-list";
import { ScoreBadge } from "@/components/stage4-score/ScoreCard";
import { personHref } from "@/lib/people-href";
import { cx, fmtDateTime } from "@/components/admin/util";

export const metadata = { title: "Candidates · Grade HR" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function href(p: { stage: "2" | "4"; q?: string; chip?: string }) {
  const u = new URLSearchParams();
  if (p.stage === "4") u.set("stage", "4");
  if (p.q) u.set("q", p.q);
  if (p.chip) u.set("chip", p.chip);
  const s = u.toString();
  return s ? `/admin?${s}` : "/admin";
}

const DECISION_STYLE = {
  shortlisted: { label: "Shortlisted", cls: "bg-ok-soft text-ok" },
  maybe: { label: "Maybe", cls: "bg-warn-soft text-warn" },
  rejected: { label: "Rejected", cls: "bg-sunken text-ink-2" },
} as const;

export default async function CandidatesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireSession();
  const sp = await searchParams;
  const stage = first(sp.stage) === "4" ? "4" : "2";
  const q = first(sp.q).trim().slice(0, 100);
  const chip = parseChip(first(sp.chip));

  const tabs = [
    { key: "2", label: "Stage 2" },
    { key: "4", label: "Stage 4" },
  ] as const;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Candidates</h1>

      <div className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-[9px] bg-[#E7E9E5] p-[3px]" role="group" aria-label="Stage">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href({ stage: t.key, q })}
            aria-current={stage === t.key ? "true" : undefined}
            className={cx(
              "rounded-[7px] px-4 py-1.5 text-sm font-medium transition-colors",
              stage === t.key ? "bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,43,.08)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {stage === "4" ? <Stage4Tab q={q} /> : <Stage2Tab q={q} chip={chip} />}
    </div>
  );
}

function SearchForm({ stage, q, chip }: { stage: "2" | "4"; q: string; chip?: string }) {
  return (
    <form method="get" action="/admin" className="flex flex-wrap items-center gap-2">
      {stage === "4" && <input type="hidden" name="stage" value="4" />}
      {chip && <input type="hidden" name="chip" value={chip} />}
      <input type="search" name="q" defaultValue={q} placeholder="Search by name or email" aria-label="Search by name or email" className="field h-9 min-w-[220px] flex-1 py-0 sm:max-w-sm" />
      <button type="submit" className="btn btn--primary btn--sm">Search</button>
      {q && <Link href={href({ stage, chip })} className="btn btn--quiet btn--sm">Clear</Link>}
    </form>
  );
}

async function Stage2Tab({ q, chip }: { q: string; chip: Stage2Chip }) {
  const res = await listStage2Candidates(q);
  if (!res.ok) {
    return (
      <>
        <SearchForm stage="2" q={q} chip={chip} />
        <Card className="overflow-hidden">
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-ink">Stage 2 results aren&apos;t available right now</p>
            <p className="mt-1 text-sm text-ink-2">{res.reason}. Try again in a moment, or open the Stage 2 board directly.</p>
            {/* Plain link on purpose: /s2 is the proxied Python app. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/s2/" className="btn btn--secondary btn--sm mt-4 inline-flex">Open Stage 2 board</a>
          </div>
        </Card>
      </>
    );
  }
  const all = res.candidates;
  const rows = filterStage2(all, chip);
  const counts = (k: Stage2Chip) => filterStage2(all, k).length;

  return (
    <>
      <p className="m-0 text-[15px] text-ink-2">
        {rows.length} candidate{rows.length === 1 ? "" : "s"}
        {(chip || q) && ` of ${all.length}${q ? " matching the search" : ""}`}
      </p>
      <div className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-[9px] bg-[#E7E9E5] p-[3px]" role="group" aria-label="Filter by decision">
        {STAGE2_CHIPS.map((c) => (
          <Link
            key={c.key}
            href={href({ stage: "2", q, chip: c.key })}
            aria-current={chip === c.key ? "true" : undefined}
            className={cx(
              "rounded-[7px] px-3 py-1.5 text-sm font-medium transition-colors",
              chip === c.key ? "bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,43,.08)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {c.label} <span className="tabular-nums text-ink-3">{counts(c.key)}</span>
          </Link>
        ))}
      </div>
      <SearchForm stage="2" q={q} chip={chip} />
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-ink">{all.length === 0 && !q ? "No Stage 2 candidates yet" : "No candidates match"}</p>
            <p className="mt-1 text-sm text-ink-2">{all.length === 0 && !q ? "They show up here once they are added on the Stage 2 board." : "Try clearing the search or the filter."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-line text-xs text-ink-3">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Rank</th>
                  <th scope="col" className="px-3 py-3 font-medium">Candidate</th>
                  <th scope="col" className="px-3 py-3 font-medium">Score</th>
                  <th scope="col" className="px-3 py-3 font-medium">Decision</th>
                  <th scope="col" className="px-3 py-3 font-medium">Summary</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium"><span className="sr-only">Board</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => <Stage2Row key={c.key || c.email} c={c} />)}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Stage2Row({ c }: { c: Stage2Candidate }) {
  const d = c.decision ? DECISION_STYLE[c.decision] : null;
  const scored = c.eligible && c.total !== null;
  const target = c.email ? personHref(c.email) : null;
  return (
    <tr className="relative transition-colors hover:bg-sunken">
      <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-ink-2">{scored && c.rank !== null ? c.rank : "–"}</td>
      <td className="px-3 py-3.5">
        {target ? (
          <Link href={target} className="font-medium text-ink after:absolute after:inset-0 after:content-['']">{c.name}</Link>
        ) : (
          <span className="font-medium text-ink">{c.name}</span>
        )}
        {c.email && <div className="mt-0.5 text-xs text-ink-3">{c.email}</div>}
      </td>
      <td className="whitespace-nowrap px-3 py-3.5">
        {scored ? (
          <span className="font-medium tabular-nums text-ink">{c.total} <span className="font-normal text-ink-3">/ {c.max}</span></span>
        ) : (
          <span className="text-ink-3">Not eligible yet</span>
        )}
      </td>
      <td className="px-3 py-3.5">
        {d ? <span className={cx("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", d.cls)}>{d.label}</span> : <span className="text-xs text-ink-3">No decision</span>}
      </td>
      <td className="max-w-[360px] px-3 py-3.5 text-ink-2">
        <span className="block truncate" title={c.summary}>{c.summary || "–"}</span>
      </td>
      <td className="whitespace-nowrap px-5 py-3.5 text-right">
        {c.link && <a href={c.link} className="relative z-10 text-xs text-ink-2 hover:text-ink hover:underline">Board</a>}
      </td>
    </tr>
  );
}

function Stage4Tab({ q }: { q: string }) {
  const { total, rows } = stage4Rows(q);
  return (
    <>
      <p className="m-0 text-[15px] text-ink-2">
        {q ? `${rows.length} of ${total}` : total} chat{total === 1 ? "" : "s"}
      </p>
      <SearchForm stage="4" q={q} />
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-ink">{total === 0 ? "No Stage 4 chats yet" : "No chats match"}</p>
            <p className="mt-1 text-sm text-ink-2">{total === 0 ? "They show up here as soon as a candidate starts." : "Try clearing the search."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-xs text-ink-3">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Candidate</th>
                  <th scope="col" className="px-3 py-3 font-medium">Started</th>
                  <th scope="col" className="px-3 py-3 font-medium">Step</th>
                  <th scope="col" className="px-3 py-3 font-medium">Score</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium"><span className="sr-only">Chat</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} className="relative transition-colors hover:bg-sunken">
                    <td className="px-5 py-3.5">
                      <Link href={personHref(r.email)} className="font-medium text-ink after:absolute after:inset-0 after:content-['']">{r.name}</Link>
                      <div className="mt-0.5 text-xs text-ink-3">{r.email}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-ink-2">{fmtDateTime(r.startedAt)}</td>
                    <td className="px-3 py-3.5 text-ink">{r.finished ? "Finished" : r.stepLabel}</td>
                    <td className="px-3 py-3.5">
                      <ScoreBadge overall={r.overall} recommendation={r.recommendation} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      <Link href={`/admin/stage4/${r.id}`} className="relative z-10 text-xs text-ink-2 hover:text-ink hover:underline">Chat</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
