import { POST_STEP, postState } from "@/lib/stage4/post-step";
import { STEPS } from "@/lib/stage4/script";
import { getSession, listMessages } from "@/lib/stage4/store";
import { finishIfExpired, remainingMs } from "@/lib/stage4/timer";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  finishIfExpired(id); // reopened after the time ran out: close it properly first
  const session = getSession(id);
  if (!session) return Response.json({ error: "Chat not found" }, { status: 404 });
  const all = listMessages(id);
  const post = postState(all);
  const messages = all.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    speaker: m.speaker,
    stepId: m.stepId,
    imageUrl: m.imagePath ? `/api/s4/sessions/${id}/images/${m.id}` : undefined,
    imageKind: m.imageKind ?? undefined,
    createdAt: m.createdAt,
  }));
  // Which half of the post card to show: upload the image, then share the prompt.
  const making = STEPS[session.stepIndex].id === POST_STEP && !session.ended && !post.done;
  const postStage = !making ? null : post.post ? "prompt" : "image";
  // Variants are internal (HR sees them in /admin/stage4); never send them to the candidate side.
  return Response.json({ name: session.name, ended: session.ended, remainingMs: remainingMs(id), postStage, postId: post.post?.id ?? null, messages });
}
