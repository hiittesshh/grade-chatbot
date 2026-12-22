import { z } from "zod";
import { createDraft, draftPng, STUDIO_STATUS, studioState, StudioError } from "@/lib/stage4/studio";
import { getSession } from "@/lib/stage4/store";

export const runtime = "nodejs";
export const maxDuration = 120;

const body = z.object({ prompt: z.string() });

/** POST {prompt} designs a draft (or a revision of the last one). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Missing prompt", code: "empty" }, { status: 400 });
  try {
    return Response.json(await createDraft(id, parsed.data.prompt));
  } catch (e) {
    if (e instanceof StudioError) return Response.json({ error: e.message, code: e.code }, { status: STUDIO_STATUS[e.code] });
    throw e;
  }
}

/** GET ?d=<draftId> returns that draft's PNG; with no `d` it lists this session's drafts. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!getSession(id)) return Response.json({ error: "Chat not found" }, { status: 404 });
  const d = new URL(request.url).searchParams.get("d");
  if (!d) return Response.json(studioState(id));
  const buf = draftPng(id, d);
  if (!buf) return Response.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "image/png", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}
