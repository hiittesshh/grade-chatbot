import type { NextRequest } from "next/server";
import { getCandidate, getMessages } from "@/lib/db";
import { ALLOWED_SWITCHES } from "@/lib/tab-rule";
import { TOPICS } from "@/lib/interview/script";

export const runtime = "nodejs";

/** What the chat page needs to show (or resume) a chat. Never includes scores or HR data. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/interviews/[id]">) {
  const { id } = await ctx.params;
  const c = getCandidate(id);
  if (!c) return Response.json({ error: "Chat not found" }, { status: 404 });
  return Response.json({
    firstName: c.fullName.trim().split(/\s+/)[0],
    ended: Boolean(c.endedAt),
    endedReason: c.endedReason,
    switchCount: c.switchCount,
    allowedSwitches: ALLOWED_SWITCHES,
    topicIndex: c.topicIndex,
    // Only how many parts there are: what each part is about stays on the server.
    topicCount: TOPICS.length,
    messages: getMessages(id).map((m) => ({ id: m.id, role: m.role, text: m.text, createdAt: m.createdAt })),
  });
}
