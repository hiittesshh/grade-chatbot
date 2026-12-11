import { getSession } from "@/lib/auth";
import { getMessages, getNotes, listCandidates, listEvaluations, listHrScores } from "@/lib/db";
import type { StoredEvaluation } from "@/lib/evaluation/evaluate";
import { scoreView } from "@/lib/admin-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A cell for Excel/Sheets: quoted, and formula-looking text defused so opening the file can't run anything. */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** HR only: every candidate as one CSV row, with their scores, notes and the full chat. */
export async function GET() {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });

  const evaluations = listEvaluations<StoredEvaluation>();
  const hrScores = listHrScores();
  const header = [
    "Ref", "Applied", "Name", "Email", "Phone", "LinkedIn", "Brand account", "Experience (years)", "Can join immediately",
    "Stage", "Chat ended", "Ended because", "Score", "Score from", "Recommendation", "Tab switches", "Paste attempts",
    "Has resume", "HR notes", "Chat transcript",
  ];
  const rows = listCandidates().map((c) => {
    const ev = evaluations.get(c.id);
    const view = scoreView(hrScores.get(c.id) ?? [], ev?.state === "done" ? ev.result : null);
    const transcript = getMessages(c.id)
      .map((m) => `${m.role === "candidate" ? c.fullName : m.role === "assistant" ? "Grade" : "Notice"}: ${m.text}`)
      .join("\n\n");
    const notes = getNotes(c.id).map((n) => `${n.author} (${n.createdAt.slice(0, 10)}): ${n.body}`).join("\n");
    return [
      c.ref, c.createdAt, c.fullName, c.email, c.phone, c.linkedin, c.social, c.experience, c.canJoinImmediately ? "Yes" : "No",
      c.status, c.endedAt ?? "", c.endedReason ?? "", view.total?.toFixed(2) ?? "", view.source === "hr" ? "HR" : view.source === "ai" ? "AI draft" : "",
      view.band?.label ?? "", c.switchCount, c.pasteAttempts, c.resumeFile ? "Yes" : "No", notes, transcript,
    ];
  });

  // BOM so Excel reads the file as UTF-8 (names, ₹, dashes).
  const csv = "﻿" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="grade-candidates-${date}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
