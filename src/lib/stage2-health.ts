export type Stage2Health = { ok: true; required: boolean } | { ok: false; problem: string };

/**
 * Is the Stage 2 (Python) app answering? Only enforced when HEALTH_REQUIRE_STAGE2=1 (set by
 * scripts/start.sh in the container); in local dev, where Stage 2 may not be running, it is skipped.
 * Any HTTP answer under 500 counts as up.
 */
export async function checkStage2(timeoutMs = 2000): Promise<Stage2Health> {
  if (process.env.HEALTH_REQUIRE_STAGE2 !== "1") return { ok: true, required: false };
  const base = (process.env.STAGE2_URL || "http://127.0.0.1:8600").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/`, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual", cache: "no-store" });
    if (res.status >= 500) return { ok: false, problem: `Stage 2 answered with an error (${res.status}).` };
    return { ok: true, required: true };
  } catch {
    return { ok: false, problem: "Stage 2 isn't answering." };
  }
}
