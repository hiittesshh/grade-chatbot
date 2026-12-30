import { finishIfExpired } from "@/lib/stage4/timer";

/** The candidate's timer reached zero. The server checks its own clock, so this cannot end a chat early. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = finishIfExpired(id);
  if (r.status === "not_found") return Response.json({ error: "Chat not found" }, { status: 404 });
  if (r.status === "busy") return Response.json({ error: "Still replying" }, { status: 429 });
  if (r.status === "running") return Response.json({ ended: false, remainingMs: r.remainingMs });
  return Response.json({ ended: true, bubbles: r.bubbles });
}
