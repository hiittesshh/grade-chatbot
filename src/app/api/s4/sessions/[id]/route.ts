import { getSession, listMessages } from "@/lib/stage4/store";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
  return Response.json({ name: session.name, ended: session.ended, messages });
}
