import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { getCandidate } from "@/lib/db";
import { openPage, recordPaste, recordSwitch } from "@/lib/interview/engine";
import { runEvaluation } from "@/lib/evaluation/run";

export const runtime = "nodejs";

const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("open"), pageId: z.string().min(8).max(64) }),
  z.object({ type: z.literal("away"), ms: z.number().min(0).max(24 * 3600_000) }),
  z.object({ type: z.literal("paste") }),
]);

/** Page opens, time away from the page, and paste attempts. The server applies the tab-switch rule. */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/interviews/[id]/events">) {
  const { id } = await ctx.params;
  if (!getCandidate(id)) return Response.json({ error: "Chat not found" }, { status: 404 });
  const parsed = eventSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid event" }, { status: 400 });

  const ev = parsed.data;
  if (ev.type === "paste") {
    recordPaste(id);
    return Response.json({ ok: true });
  }
  const result = ev.type === "open" ? openPage(id, ev.pageId) : recordSwitch(id, "away", ev.ms);
  if (result?.cancelled) {
    after(async () => {
      await runEvaluation(id);
    });
  }
  return Response.json({ ok: true, switch: result });
}
