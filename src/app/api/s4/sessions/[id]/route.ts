import { getSession, listMessages } from "@/lib/stage4/store";
import { finishIfExpired, remainingMs } from "@/lib/stage4/timer";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  finishIfExpired(id); // reopened after the time ran out: close it properly first
  const session = getSession(id);
  if (!session) return Response.json({ error: "Chat not found" }, { status: 404 });
  const messages = listMessages(id).map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    speaker: m.speaker,
    stepId: m.stepId,
    imageUrl: m.imagePath ? `/api/s4/sessions/${id}/images/${m.id}` : undefined,
    createdAt: m.createdAt,
  }));
  // Variants are internal (HR sees them in /admin/stage4); never send them to the candidate side.
  return Response.json({ name: session.name, ended: session.ended, remainingMs: remainingMs(id), messages });
}
