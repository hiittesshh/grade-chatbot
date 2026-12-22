import type { NextRequest } from "next/server";
import { getCandidate, getMessages } from "@/lib/db";
import { TOPICS } from "@/lib/interview/script";
import { linksOpen, screenshotOpen } from "@/lib/interview/engine";

export const runtime = "nodejs";

/** What the chat page needs to show (or resume) a chat. Never includes scores, tab-switch counts or other HR data. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/interviews/[id]">) {
  const { id } = await ctx.params;
  const c = getCandidate(id);
  if (!c) return Response.json({ error: "Chat not found" }, { status: 404 });
  const messages = getMessages(id);
  return Response.json({
    firstName: c.fullName.trim().split(/\s+/)[0],
    ended: Boolean(c.endedAt),
    endedReason: c.endedReason,
    topicIndex: c.topicIndex,
    // Only how many parts there are: what each part is about stays on the server.
    topicCount: TOPICS.length,
    // The open question asks for a link: switching tabs is free and links can be pasted.
    linksOpen: linksOpen(c, messages),
    // The open question asks for a screenshot: the chat offers an image upload.
    screenshotOpen: screenshotOpen(c, messages),
    // Older chats stored tab-switch notices in the chat: HR still sees them, the candidate doesn't.
    messages: messages.filter((m) => m.role !== "notice").map((m) => ({ id: m.id, role: m.role, text: m.text, createdAt: m.createdAt, image: Boolean(m.image) })),
  });
}
