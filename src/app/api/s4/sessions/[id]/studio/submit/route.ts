import { z } from "zod";
import { S4Error } from "@/lib/stage4/engine";
import { STUDIO_STATUS, StudioError, submitDraft } from "@/lib/stage4/studio";

export const runtime = "nodejs";
export const maxDuration = 120;

const body = z.object({ draftId: z.string().min(1).max(64) });

/** Submits a studio draft as the candidate's post: the same engine path as an uploaded image. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Missing draftId" }, { status: 400 });
  try {
    return Response.json(await submitDraft(id, parsed.data.draftId));
  } catch (e) {
    if (e instanceof StudioError) return Response.json({ error: e.message, code: e.code }, { status: STUDIO_STATUS[e.code] });
    if (e instanceof S4Error) return Response.json({ error: e.message, code: e.code }, { status: 409 });
    throw e;
  }
}
