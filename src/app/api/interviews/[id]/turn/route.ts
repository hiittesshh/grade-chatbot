import { after, type NextRequest } from "next/server";
import { ai } from "@/lib/ai";
import { getCandidate } from "@/lib/db";
import { ChatBusyError, ChatClosedError, runTurn, type ChatEvent, type ScreenshotUpload } from "@/lib/interview/engine";
import { runEvaluation } from "@/lib/evaluation/run";
import { messageSchema, SCREENSHOT_ERROR, SCREENSHOT_MAX_BYTES, SCREENSHOT_TEXT, screenshotKind } from "@/lib/validation";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Sends the candidate's message (or opens the chat when there's no text) and streams the
 * interviewer's reply back as newline-delimited JSON events. A message with a screenshot comes as a
 * form (fields "text", optional, and "image"); everything else as JSON.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/interviews/[id]/turn">) {
  const { id } = await ctx.params;
  if (!getCandidate(id)) return Response.json({ error: "Chat not found" }, { status: 404 });

  let text: string | null = null;
  let screenshot: ScreenshotUpload | undefined;
  let rawText: unknown = undefined;
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("image");
    if (!form || !(file instanceof File)) return Response.json({ error: SCREENSHOT_ERROR }, { status: 400 });
    const bytes = file.size > 0 && file.size <= SCREENSHOT_MAX_BYTES ? new Uint8Array(await file.arrayBuffer()) : null;
    const kind = bytes && screenshotKind(bytes.subarray(0, 12));
    if (!bytes || !kind) return Response.json({ error: SCREENSHOT_ERROR }, { status: 400 });
    screenshot = { bytes, ext: kind };
    const typed = form.get("text");
    rawText = typeof typed === "string" && typed.trim() ? typed : SCREENSHOT_TEXT;
  } else {
    const body = (await request.json().catch(() => ({}))) as { text?: unknown };
    rawText = body.text;
  }
  if (rawText !== undefined && rawText !== null) {
    const parsed = messageSchema.safeParse({ text: rawText });
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid message" }, { status: 400 });
    text = parsed.data.text;
  }

  // When this reply ends the chat, draft the evaluation after the response is sent.
  after(async () => {
    if (getCandidate(id)?.endedAt) await runEvaluation(id);
  });

  const encoder = new TextEncoder();
  const turn = runTurn(ai(), id, text, request.signal, screenshot);

  // Surface "busy" or "closed" as a plain HTTP error before streaming starts.
  let first: IteratorResult<ChatEvent>;
  try {
    first = await turn.next();
  } catch (e) {
    if (e instanceof ChatBusyError) return Response.json({ error: "Please wait for the reply first." }, { status: 409 });
    if (e instanceof ChatClosedError) return Response.json({ error: e.message }, { status: 410 });
    console.error("[turn]", e);
    return Response.json({ error: "Something went wrong on our side. Please try again." }, { status: 502 });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: ChatEvent) => controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      try {
        if (!first.done) send(first.value);
        for await (const ev of turn) send(ev);
      } catch (e) {
        console.error("[turn]", e);
        send({ type: "error", message: "The reply got cut off. Please try again." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
