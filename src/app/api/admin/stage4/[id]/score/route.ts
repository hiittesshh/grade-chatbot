import { getSession } from "@/lib/auth";
import { latestDoneScore, latestScore } from "@/lib/stage4/score-store";
import { requestScore } from "@/lib/stage4/scoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

/** HR only. The newest attempt (any status) and the newest finished scorecard, so a re-score never hides the last good one. */
function snapshot(id: string) {
  return { latest: latestScore(id), lastDone: latestDoneScore(id) };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id } = await params;
  return Response.json(snapshot(id), { headers: NO_STORE });
}

/** Starts a (re-)score in the background and answers at once; poll GET until latest.status is done or failed. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id } = await params;
  const r = requestScore(id);
  if (!r.ok) {
    if (r.reason === "not_found") return Response.json({ error: "No such chat" }, { status: 404 });
    if (r.reason === "empty") return Response.json({ error: "The candidate has not written anything yet" }, { status: 400 });
    return Response.json({ error: "A score is already being worked out", ...snapshot(id) }, { status: 409, headers: NO_STORE });
  }
  return Response.json(snapshot(id), { status: 202, headers: NO_STORE });
}
