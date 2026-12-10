import type { NextRequest } from "next/server";
import { createCandidate, DuplicateEmailError } from "@/lib/db";
import { detailsSchema, fieldErrors } from "@/lib/validation";

export const runtime = "nodejs";

/** The details screen posts here. Creates the candidate and their chat. */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "We couldn't read that. Please try again." }, { status: 400 });
  }
  const parsed = detailsSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Please check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) }, { status: 400 });
  }
  try {
    const c = createCandidate(parsed.data, { userAgent: request.headers.get("user-agent") ?? "" });
    return Response.json({ id: c.id });
  } catch (e) {
    if (e instanceof DuplicateEmailError) {
      const msg = "This email has already been used for a chat. If you got cut off, open the chat again from the same browser.";
      return Response.json({ error: msg, fieldErrors: { email: msg } }, { status: 409 });
    }
    throw e;
  }
}
