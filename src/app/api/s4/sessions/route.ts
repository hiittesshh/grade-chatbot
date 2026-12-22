import { z } from "zod";
import { startSession } from "@/lib/stage4/engine";

const body = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().max(200).pipe(z.email()),
});

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please enter your name and a valid email." }, { status: 400 });
  const session = await startSession(parsed.data.name, parsed.data.email);
  return Response.json({ id: session.id }, { status: 201 });
}
