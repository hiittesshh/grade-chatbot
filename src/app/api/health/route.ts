import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Health check for the host: the server is up and the database opens and answers. */
export function GET() {
  try {
    db().prepare("SELECT 1").get();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
