import "server-only";
import { anthropicClient } from "./anthropic";
import { claudeCliClient } from "./claude-cli";
import { fakeClient } from "./fake";
import type { AiClient } from "./types";

/**
 * Which AI runs the chat. Set AI_PROVIDER to force one:
 * - "anthropic": the Claude API, using ANTHROPIC_API_KEY (use this for real candidates)
 * - "claude-cli": the Claude Code CLI signed in on this computer (local testing until the key arrives)
 * - "fake": canned replies, for tests and browser scripts
 * Unset: the Claude API when ANTHROPIC_API_KEY is set, otherwise the local CLI.
 */
let cached: AiClient | null = null;

export function ai(): AiClient {
  if (cached) return cached;
  // In production the Claude API is the only real choice: a server has no signed-in CLI.
  const fallback = process.env.ANTHROPIC_API_KEY || process.env.NODE_ENV === "production" ? "anthropic" : "claude-cli";
  const choice = process.env.AI_PROVIDER || fallback;
  cached = choice === "anthropic" ? anthropicClient() : choice === "fake" ? fakeClient() : claudeCliClient();
  return cached;
}

/** Tests can swap in their own client. */
export function setAiForTests(client: AiClient | null) {
  cached = client;
}
