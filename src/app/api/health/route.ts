import { db } from "@/lib/db";
import { storageStatus } from "@/lib/storage-check";

export const dynamic = "force-dynamic";

/**
 * Health check for the host: the server is up, the database answers, and it's stored somewhere
 * that survives deploys. On Railway a failing check stops the new deploy from going live, so the
 * old one (and its data) keeps running instead of an empty database replacing it.
 */
export function GET() {
  const storage = storageStatus();
  if (!storage.persistent) {
    console.error("[health] storage is not persistent:", storage.problem);
    return Response.json({ ok: false, problem: storage.problem }, { status: 503 });
  }
  try {
    db().prepare("SELECT 1").get();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false, problem: "The database didn't open." }, { status: 503 });
  }
}
