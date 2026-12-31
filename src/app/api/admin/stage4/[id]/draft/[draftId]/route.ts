import { getSession } from "@/lib/auth";
import { readImage } from "@/lib/stage4/images";
import { getDraft } from "@/lib/stage4/store";

export const runtime = "nodejs";

/** HR only: the PNG of one studio draft (older chats only). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id, draftId } = await params;
  const draft = getDraft(id, draftId);
  const buf = draft ? readImage(draft.pngPath) : null;
  if (!buf) return Response.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "image/png", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
