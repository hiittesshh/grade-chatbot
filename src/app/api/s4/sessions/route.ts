import { z } from "zod";
import { startSession } from "@/lib/stage4/engine";
import { scheduleFinish } from "@/lib/stage4/timer";

const body = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().max(200).pipe(z.email()),
  // Indian mobile, 10 digits (the +91 is shown on the form). Optional here; the form requires it.
  phone: z.string().regex(/^[6-9]\d{9}$/).optional(),
});

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please enter your name, a valid email and a 10-digit mobile number." }, { status: 400 });
  const session = await startSession(parsed.data.name, parsed.data.email, parsed.data.phone ?? null);
  scheduleFinish(session.id);
  return Response.json({ id: session.id }, { status: 201 });
}
