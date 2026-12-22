import { mimeOfPath, readImage } from "@/lib/stage4/images";
import { getMessage } from "@/lib/stage4/store";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const { id, messageId } = await params;
  const m = getMessage(id, messageId);
  const buf = m?.imagePath ? readImage(m.imagePath) : null;
  if (!m?.imagePath || !buf) return Response.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": mimeOfPath(m.imagePath), "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}
