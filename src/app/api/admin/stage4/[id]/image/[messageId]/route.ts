import { getSession } from "@/lib/auth";
import { mimeOfPath, readImage } from "@/lib/stage4/images";
import { getMessage } from "@/lib/stage4/store";

export const runtime = "nodejs";

/** HR only: a candidate's uploaded or studio image from a Stage 4 chat. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id, messageId } = await params;
  const m = getMessage(id, messageId);
  const buf = m?.imagePath ? readImage(m.imagePath) : null;
  if (!m?.imagePath || !buf) return Response.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": mimeOfPath(m.imagePath), "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
