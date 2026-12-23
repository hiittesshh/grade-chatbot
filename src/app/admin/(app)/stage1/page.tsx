import Link from "next/link";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { getMessages, listCandidates, listEvaluations, listHrScores } from "@/lib/db";
import type { StoredEvaluation } from "@/lib/evaluation/evaluate";
import { hasLinks, scoreView } from "@/lib/admin-view";
import { STATUSES, type Status } from "@/lib/statuses";
import { BandChip, FlagChip, StatusBadge } from "@/components/admin/bits";
import { personHref } from "@/lib/people-href";
import { cx, displayPhone, fmtDate } from "@/components/admin/util";

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function href(params: { status?: string; q?: string }) {
  const u = new URLSearchParams();
  if (params.status) u.set("status", params.status);
  if (params.q) u.set("q", params.q);
  const s = u.toString();
  return s ? `/admin/stage1?${s}` : "/admin/stage1";
}

export default async function CandidatesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireSession();
  const sp = await searchParams;
  const statusParam = first(sp.status);
  const status = (STATUSES as readonly string[]).includes(statusParam) ? (statusParam as Status) : "";
  const q = first(sp.q).trim().slice(0, 100);

  const all = listCandidates(); // newest first
  const evaluations = listEvaluations<StoredEvaluation>();
  const hrScores = listHrScores();
  const counts = new Map<string, number>();
  for (const c of all) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);

  const needle = q.toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const rows = all.filter((c) => {
    if (status && c.status !== status) return false;
    if (!needle) return true;
    return (
      c.fullName.toLowerCase().includes(needle) ||
      c.email.toLowerCase().includes(needle) ||
      (digits.length >= 3 && c.phone.includes(digits))
    );
  });
  const filtered = Boolean(status || q);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Stage 1 chats</h1>
          <p className="m-0 text-[15px] text-ink-2">
            {filtered ? `${rows.length} of ${all.length}` : all.length} candidate{all.length === 1 ? "" : "s"}
          </p>
        </div>
        {/* Plain links: the browser downloads the file. Both include every candidate, whatever the filter. */}
        <div className="flex flex-wrap gap-2">
          <a href="/api/admin/export/csv" className="btn btn--secondary btn--sm" title="Every candidate with scores, notes and the full chat, for Excel or Sheets">
            Export CSV
          </a>
          <a href="/api/admin/export/backup" className="btn btn--secondary btn--sm" title="The whole database as one file, to keep or restore from">
            Download full backup
          </a>
        </div>
      </div>

      <div className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-[9px] bg-[#E7E9E5] p-[3px]" role="group" aria-label="Filter by stage">
        <StripPill active={!status} to={href({ q })} label="All" count={all.length} />
        {STATUSES.filter((s) => (counts.get(s) ?? 0) > 0 || status === s).map((s) => (
          <StripPill key={s} active={status === s} to={href({ status: s, q })} label={s} count={counts.get(s) ?? 0} />
        ))}
      </div>

      <form method="get" action="/admin/stage1" className="flex flex-wrap items-center gap-2">
        {status && <input type="hidden" name="status" value={status} />}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search by name, email or phone"
          aria-label="Search candidates"
          className="field h-9 min-w-[220px] flex-1 py-0 sm:max-w-sm"
        />
        <button type="submit" className="btn btn--primary btn--sm">
          Search
        </button>
        {filtered && (
          <Link href="/admin/stage1" className="btn btn--quiet btn--sm">
            Clear
          </Link>
        )}
      </form>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-ink">{all.length === 0 ? "No candidates yet" : "No candidates match"}</p>
            <p className="mt-1 text-sm text-ink-2">
              {all.length === 0 ? "They show up here as soon as they start the chat." : "Try clearing the search or picking another stage."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead className="border-b border-line text-xs text-ink-3">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">Candidate</th>
                  <th scope="col" className="px-3 py-3 font-medium">Stage</th>
                  <th scope="col" className="px-3 py-3 font-medium">Score</th>
                  <th scope="col" className="px-3 py-3 font-medium">Flags</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Applied</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => {
                  const ev = evaluations.get(c.id);
                  const done = ev?.state === "done" ? ev.result : null;
                  const hr = hrScores.get(c.id) ?? [];
                  const view = scoreView(hr, done);
                  const claims = done ? (done.ai.criteria.ai.score ?? 0) >= 3 && !hasLinks(getMessages(c.id)) : false;
                  const needsReview = Boolean(done?.needsReview.length);
                  const pending = c.endedAt && !done && ev?.state !== "failed";
                  return (
                    <tr key={c.id} className="relative transition-colors hover:bg-sunken">
                      <td className="px-5 py-3.5">
                        <Link href={`/admin/candidates/${c.id}`} className="font-medium text-ink after:absolute after:inset-0 after:content-['']">
                          {c.fullName}
                        </Link>
                        <div className="mt-0.5 text-xs text-ink-3">
                          {c.experience} years · {displayPhone(c.phone)} · <Link href={personHref(c.email)} className="relative z-10 hover:underline">{c.email}</Link>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        {view.total === null ? (
                          <span className="text-ink-3">{pending ? "Drafting…" : "–"}</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium tabular-nums text-ink">{view.total.toFixed(2)}</span>
                            {view.source === "ai" && <span className="text-xs text-ink-3">AI draft</span>}
                            {view.band && <BandChip band={view.band.band} label={view.band.label} />}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {c.switchCount > 0 && <FlagChip title="Times they left the page (counted)">Tab switches ×{c.switchCount}</FlagChip>}
                          {c.pasteAttempts > 0 && <FlagChip title="Times they tried to paste">Paste attempts ×{c.pasteAttempts}</FlagChip>}
                          {c.asideCount > 0 && <FlagChip title="Messages that didn't answer the question (not scored)">Off topic ×{c.asideCount}</FlagChip>}
                          {c.endedReason === "left_early" && <FlagChip title="The candidate confirmed they wanted to stop">Ended the chat early</FlagChip>}
                          {claims && <FlagChip title="Claims shipped AI work but shared no link">Claims without link</FlagChip>}
                          {needsReview && <FlagChip title="An AI quote wasn't found in the chat">Needs review</FlagChip>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right text-ink-3">{fmtDate(c.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function StripPill({ active, to, label, count }: { active: boolean; to: string; label: string; count: number }) {
  return (
    <Link
      href={to}
      aria-current={active ? "true" : undefined}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "bg-surface text-ink shadow-[0_1px_2px_rgba(23,33,43,.08)]" : "text-ink-2 hover:text-ink",
      )}
    >
      {label}
      <span className="tabular-nums text-ink-3">{count}</span>
    </Link>
  );
}
