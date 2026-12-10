import "server-only";
import { ai } from "../ai";
import { getCandidate, getEvaluation, getMessages, saveEvaluation } from "../db";
import { evaluate } from "./evaluate";

const running = new Set<string>();

/**
 * Drafts the AI evaluation for a finished chat and stores it. Safe to call more than once:
 * a chat already scored (or being scored) is skipped unless `force` is set.
 */
export async function runEvaluation(candidateId: string, opts: { force?: boolean } = {}) {
  if (running.has(candidateId)) return;
  const existing = getEvaluation(candidateId);
  if (existing && existing.state !== "failed" && !opts.force) return;
  const c = getCandidate(candidateId);
  if (!c?.endedAt) return;
  const messages = getMessages(candidateId);
  if (!messages.some((m) => m.role === "candidate")) return;

  running.add(candidateId);
  const client = ai();
  saveEvaluation(candidateId, "pending", { provider: client.name });
  try {
    const result = await evaluate(client, c, messages);
    saveEvaluation(candidateId, "done", { result, provider: client.name });
  } catch (e) {
    saveEvaluation(candidateId, "failed", { error: e instanceof Error ? e.message : String(e), provider: client.name });
  } finally {
    running.delete(candidateId);
  }
}
