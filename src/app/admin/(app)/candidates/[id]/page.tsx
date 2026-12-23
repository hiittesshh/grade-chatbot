import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { getCandidate, getEvaluation, getHistory, getHrScores, getMessages, getNotes, getSwitchEvents } from "@/lib/db";
import { systemFlags, type StoredEvaluation } from "@/lib/evaluation/evaluate";
import { REVIEWER_GUIDE, weightedScore } from "@/lib/evaluation/rubric";
import { averageScores, hasLinks } from "@/lib/admin-view";
import { shortLinkedin } from "@/lib/validation";
import { notCountedReason } from "@/lib/tab-rule";
import { AiDraft } from "@/components/admin/ai-draft";
import { StatusBadge } from "@/components/admin/bits";
import { More } from "@/components/admin/more";
import { NoteForm } from "@/components/admin/note-form";
import { ScoringForm } from "@/components/admin/scoring-form";
import { StatusControls } from "@/components/admin/status-controls";
import { Transcript } from "@/components/admin/transcript";
import { displayPhone, fmtDate, fmtDateTime, fmtDuration, fmtMs, telHref } from "@/components/admin/util";

const GUIDE_LABEL = { finance: "Finance", ai: "AI", growth: "Growth" } as const;

export default async function CandidatePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const c = /^[A-Za-z0-9-]{8,64}$/.test(id) ? getCandidate(id) : null;
  if (!c) notFound();

  const messages = getMessages(c.id);
  const switches = getSwitchEvents(c.id);
  const evaluation = getEvaluation<StoredEvaluation>(c.id);
  const ev = evaluation?.state === "done" ? evaluation.result : null;
  const hrScores = getHrScores(c.id);
  const notes = getNotes(c.id);
  const history = getHistory(c.id);
  const mine = hrScores.find((s) => s.reviewer === session.reviewer);
  const others = hrScores.filter((s) => s.reviewer !== session.reviewer);

  const flags = [...systemFlags(c, switches, hasLinks(messages), ev?.ai ?? null), ...(ev?.ai.flags ?? [])];
  const questions = ev?.ai.hrQuestions ?? [];

  const durationSec = c.startedAt && c.endedAt ? (Date.parse(c.endedAt) - Date.parse(c.startedAt)) / 1000 : null;
  const candidateMsgs = messages.filter((m) => m.role === "candidate").length;
  const facts = [
    `${c.experience} years of experience`,
    c.canJoinImmediately && "Can join immediately",
    `Applied ${fmtDate(c.createdAt)}`,
    c.endedAt
      ? `Chat: ${candidateMsgs} replies${durationSec && durationSec > 0 ? `, ${fmtDuration(durationSec)}` : ""}`
      : `Chat in progress, ${candidateMsgs} replies so far`,
  ].filter(Boolean) as string[];

  const avgHr = hrScores.length ? averageScores(hrScores) : null;

  return (
    <div className="space-y-5">
      <Link href="/admin/stage1" className="inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
        <svg aria-hidden width="14" height="14" viewBox="0 0 14 14">
          <path d="M8.5 3 4.5 7l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        All Stage 1 chats
      </Link>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-ink">{c.fullName}</h1>
              <StatusBadge status={c.status} />
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
              {facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <a href={`mailto:${c.email}`} className="btn btn--secondary btn--sm" title={c.email}>
                Email
              </a>
              <a href={telHref(c.phone)} className="btn btn--secondary btn--sm">
                Call {displayPhone(c.phone)}
              </a>
              {c.linkedin && (
                <a href={c.linkedin} target="_blank" rel="noopener noreferrer" className="btn btn--secondary btn--sm" title={c.linkedin}>
                  {shortLinkedin(c.linkedin)}
                </a>
              )}
              {c.social && (
                <a href={c.social} target="_blank" rel="noopener noreferrer" className="btn btn--secondary btn--sm" title={`Brand account they manage: ${c.social}`}>
                  Manages {shortLinkedin(c.social)}
                </a>
              )}
              {c.resumeFile ? (
                <a href={`/api/admin/resume/${c.id}`} className="btn btn--secondary btn--sm" title={c.resumeName || "Resume"}>
                  Download resume
                </a>
              ) : (
                <span className="self-center text-sm text-ink-3">No resume uploaded</span>
              )}
            </div>
          </div>
          <div className="w-full sm:w-auto">
            <p className="mb-1.5 text-xs text-ink-3">Stage</p>
            <StatusControls key={c.status} candidateId={c.id} current={c.status} />
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {flags.length > 0 && (
            <Card className="border-warn/40 bg-warn-soft p-5">
              <h2 className="text-[15px] font-semibold text-ink">Worth checking</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
                {flags.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </Card>
          )}

          <AiDraft c={c} evaluation={evaluation} />

          <Card className="p-5">
            <h2 className="mb-4 text-[15px] font-semibold text-ink">Chat</h2>
            <Transcript messages={messages} candidateName={c.fullName} />
          </Card>

          {switches.length > 0 && (
            <Card>
              <More title={`Tab-switch log (${switches.length})`}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead className="text-xs text-ink-3">
                      <tr>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Time</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">What happened</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Away</th>
                        <th scope="col" className="py-1.5 font-medium">Counted?</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {switches.map((s, i) => (
                        <tr key={i}>
                          <td className="whitespace-nowrap py-1.5 pr-3 text-ink-2">{fmtDateTime(s.at)}</td>
                          <td className="py-1.5 pr-3 text-ink">{s.kind === "away" ? "Left the page" : "Closed or reloaded"}</td>
                          <td className="py-1.5 pr-3 tabular-nums text-ink-2">{s.kind === "away" ? fmtMs(s.ms) : "Unknown"}</td>
                          <td className={s.counted ? "py-1.5 font-medium text-ink" : "py-1.5 text-ink-3"}>
                            {s.counted ? "Counted" : `Not counted (${notCountedReason(s)})`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </More>
            </Card>
          )}
        </div>

        <aside className="min-w-0 space-y-4 lg:sticky lg:top-5 lg:max-h-[calc(100vh-2.5rem)] lg:self-start lg:overflow-y-auto">
          <Card className="p-5">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Your score</h2>
              {mine && <span className="text-xs text-ink-3">Saved {fmtDate(mine.updatedAt)}</span>}
            </div>
            <ScoringForm
              candidateId={c.id}
              hasSaved={Boolean(mine)}
              initial={mine ? { reasoning: mine.reasoning, ai: mine.ai, growth: mine.growth, finance: mine.finance } : {}}
            />
          </Card>

          {others.length > 0 && (
            <Card className="p-5">
              <h2 className="text-[15px] font-semibold text-ink">Other reviewers</h2>
              <ul className="mt-2 divide-y divide-line text-sm">
                {others.map((s) => (
                  <li key={s.reviewer} className="flex justify-between py-1.5">
                    <span className="text-ink-2">{s.reviewer}</span>
                    <span className="tabular-nums text-ink">{weightedScore(s)?.toFixed(2)}</span>
                  </li>
                ))}
                {avgHr && hrScores.length > 1 && (
                  <li className="flex justify-between pt-2 font-medium">
                    <span className="text-ink">Average of all</span>
                    <span className="tabular-nums text-ink">{weightedScore(avgHr)?.toFixed(2)}</span>
                  </li>
                )}
              </ul>
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">Notes</h2>
            {notes.length > 0 && (
              <ul className="mt-3 space-y-3">
                {notes.map((n) => (
                  <li key={n.id} className="text-sm">
                    <p className="whitespace-pre-wrap break-words text-ink">{n.body}</p>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {n.author}, {fmtDateTime(n.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <NoteForm candidateId={c.id} />
            </div>
          </Card>

          <Card className="divide-y divide-line">
            <More title="Questions for the HR call">
              {questions.length > 0 && (
                <ul className="mb-3 list-disc space-y-1.5 pl-5 text-sm text-ink">
                  {questions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              )}
              <p className="mb-1.5 text-xs text-ink-3">Standard probes</p>
              <ul className="space-y-2 text-sm text-ink-2">
                {(Object.keys(REVIEWER_GUIDE) as (keyof typeof REVIEWER_GUIDE)[]).map((k) => (
                  <li key={k}>
                    <span className="font-medium text-ink">{GUIDE_LABEL[k]}: </span>
                    {REVIEWER_GUIDE[k].probe}
                  </li>
                ))}
              </ul>
            </More>
            <More title="History">
              {history.length === 0 ? (
                <p className="text-sm text-ink-3">No stage changes yet.</p>
              ) : (
                <ol className="space-y-2 text-sm">
                  {history.map((h) => (
                    <li key={h.id}>
                      <p className="text-ink">{h.fromStatus ? `${h.fromStatus} to ${h.toStatus}` : h.toStatus}</p>
                      {h.reason && <p className="text-ink-2">{h.reason}</p>}
                      <p className="text-xs text-ink-3">
                        {h.changedBy}, {fmtDateTime(h.createdAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </More>
          </Card>
        </aside>
      </div>
    </div>
  );
}
