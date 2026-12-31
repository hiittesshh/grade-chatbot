import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { getDetail, transcriptText } from "@/lib/stage4/admin-view";
import { CopyTranscript } from "@/components/admin/stage4-copy";
import { personHref } from "@/lib/people-href";
import { fmtDateTime, fmtDuration, fmtTime } from "@/components/admin/util";
import { ScoreCard } from "@/components/stage4-score/ScoreCard";
import { latestDoneScore, latestScore } from "@/lib/stage4/score-store";

export const metadata = { title: "Stage 4 chat · Grade HR" };
export const dynamic = "force-dynamic";

const KIND_LABEL = { studio: "Built in the studio", uploaded: "Uploaded by the candidate", none: "No post yet" } as const;

export default async function Stage4DetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const { id } = await params;
  const d = /^[A-Za-z0-9_-]{8,64}$/.test(id) ? getDetail(id) : null;
  if (!d) notFound();

  return (
    <div className="space-y-5">
      <Link href="/admin/stage4" className="text-sm text-ink-2 hover:text-ink print:hidden">&larr; All Stage 4 chats</Link>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{d.name}</h1>
            <p className="text-sm text-ink-2"><Link href={personHref(d.email)} className="hover:underline">{d.email}</Link>{d.phone && <> · <a href={`tel:+91${d.phone}`} className="hover:underline">+91 {d.phone}</a></>}</p>
          </div>
          <CopyTranscript text={transcriptText(d)} />
        </div>
        <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Fact k="Started" v={fmtDateTime(d.startedAt)} />
          <Fact k="Ended" v={d.endedAt ? `${fmtDateTime(d.endedAt)}${d.timedOut ? ` (time ran out at ${d.stepLabel})` : ""}` : `In progress (at ${d.stepLabel})`} />
          <Fact k="Duration" v={fmtDuration(d.durationMs / 1000)} />
          {d.variants.map((v) => <Fact key={v.label} k={v.label} v={v.value} />)}
        </dl>
      </Card>

      <ScoreCard sessionId={id} initial={{ latest: latestScore(id), lastDone: latestDoneScore(id) }} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-5">
          <h2 className="text-base font-semibold text-ink">Transcript</h2>
          {d.groups.length === 0 && <p className="mt-3 text-sm text-ink-3">No messages yet.</p>}
          {d.groups.map((g, gi) => (
            <section key={gi} className="mt-5" aria-label={g.label}>
              <h3 className="border-b border-line pb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">{g.label}</h3>
              <ul className="mt-3 space-y-3">
                {g.messages.map((m) => (
                  <li key={m.id} className={m.role === "candidate" ? "flex flex-col items-end" : "flex flex-col items-start"}>
                    <div className="mb-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                      <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: m.speakerColor }} />
                      <span className="font-medium text-ink-2">{m.speakerName}</span>
                      <span>{fmtTime(m.createdAt)}</span>
                    </div>
                    <div
                      className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2 text-sm text-ink ${m.role === "candidate" ? "border-brand/20 bg-brand-soft" : "border-line bg-sunken"}`}
                      style={{ borderLeft: `3px solid ${m.speakerColor}` }}
                    >
                      {m.text}
                      {m.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.imageUrl} alt={m.imageLabel} loading="lazy" className="mt-2 max-h-80 w-auto rounded-lg border border-line" />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Post</h2>
            <p className="mt-0.5 text-sm text-ink-2">{KIND_LABEL[d.post.kind]}</p>
            {d.post.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={d.post.imageUrl} alt="Final post" className="mt-3 w-full rounded-lg border border-line" />
            )}
            {d.post.kind === "uploaded" && (
              <div className="mt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">Prompt they used</h3>
                {!d.post.prompt && <p className="mt-2 text-sm text-ink-2">Not shared.</p>}
                {d.post.prompt?.text && <p className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-ink">{d.post.prompt.text}</p>}
                {d.post.prompt?.imageUrl && (
                  <a href={d.post.prompt.imageUrl} target="_blank" rel="noreferrer" className="mt-2 block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={d.post.prompt.imageUrl} alt="Screenshot of their prompt" loading="lazy" className="w-full rounded-lg border border-line" />
                    <span className="mt-1 block text-xs text-ink-3">Open the screenshot full size</span>
                  </a>
                )}
              </div>
            )}
            {d.post.drafts.length > 0 && (
              <div className="mt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">Studio prompt trail</h3>
                <ol className="mt-2 space-y-3">
                  {d.post.drafts.map((dr) => (
                    <li key={dr.id} className="flex gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={dr.imageUrl} alt={`Draft ${dr.n}`} loading="lazy" className="size-20 shrink-0 rounded-md border border-line object-cover object-top" />
                      <div className="min-w-0 text-sm">
                        <div className="font-medium text-ink">
                          Draft {dr.n} <span className="text-xs font-normal text-ink-3">{dr.n === 1 ? "first prompt" : "change request"} · {fmtTime(dr.createdAt)}</span>
                          {dr.submitted && <span className="ml-2 rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">Submitted</span>}
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-ink-2">{dr.prompt}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Quick facts</h2>
            <dl className="mt-2 grid gap-y-1.5 text-sm">
              <Fact k="Messages" v={`${d.facts.totalMessages} (${d.facts.candidateMessages} from the candidate)`} />
              <Fact k="Avg reply length" v={d.facts.avgReplyChars ? `${d.facts.avgReplyChars} characters` : "No typed replies yet"} />
            </dl>
            <table className="mt-3 w-full text-sm">
              <thead className="text-xs text-ink-3"><tr><th className="py-1 text-left font-medium">Step</th><th className="py-1 text-right font-medium">All</th><th className="py-1 text-right font-medium">Candidate</th></tr></thead>
              <tbody className="divide-y divide-line">
                {d.facts.perStep.map((s) => (
                  <tr key={s.stepId}><td className="py-1.5 text-ink">{s.label}</td><td className="py-1.5 text-right tabular-nums text-ink-2">{s.total}</td><td className="py-1.5 text-right tabular-nums text-ink-2">{s.candidate}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-3">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}
