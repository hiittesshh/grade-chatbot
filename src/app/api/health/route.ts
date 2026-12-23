import { db } from "@/lib/db";
import { storageStatus } from "@/lib/storage-check";
import { checkStage2 } from "@/lib/stage2-health";

export const dynamic = "force-dynamic";

/**
 * Health check for the host: the server is up, the database answers, it's stored somewhere
 * that survives deploys, and (when HEALTH_REQUIRE_STAGE2=1, the container default) the Stage 2
 * app answers too. On Railway a failing check stops the new deploy from going live, so the
 * old one (and its data) keeps running instead of an empty database replacing it.
 */
export async function GET() {
  const storage = storageStatus();
  if (!storage.persistent) {
    console.error("[health] storage is not persistent:", storage.problem);
    return Response.json({ ok: false, problem: storage.problem }, { status: 503 });
  }
  try {
    db().prepare("SELECT 1").get();
  } catch {
    return Response.json({ ok: false, problem: "The database didn't open." }, { status: 503 });
  }
  const s2 = await checkStage2();
  if (!s2.ok) {
    console.error("[health] stage 2:", s2.problem);
    return Response.json({ ok: false, problem: s2.problem }, { status: 503 });
  }
  return Response.json({ ok: true, stage2: s2.required ? "up" : "not checked" });
}
