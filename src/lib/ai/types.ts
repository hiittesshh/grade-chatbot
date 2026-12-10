import type { z } from "zod";

export const MODEL = "claude-opus-5-5";

export type Effort = "low" | "medium" | "high";

/** One turn of the conversation as the AI sees it. */
export type ChatTurn = { role: "user" | "assistant"; text: string };

export type StreamArgs = {
  system: string;
  turns: ChatTurn[];
  /** Operator note for this turn only (current topic, whether to move on). Never shown to anyone. */
  note: string;
  effort: Effort;
  maxTokens: number;
};

export type JsonArgs<T> = {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  effort: Effort;
  maxTokens: number;
};

/**
 * Anything that can run the interviewer and the scorer. The app picks one in src/lib/ai/index.ts:
 * the Claude API (ANTHROPIC_API_KEY), the local Claude Code CLI, or a fake for tests.
 */
export interface AiClient {
  readonly name: "anthropic" | "claude-cli" | "fake";
  /** Streams the interviewer's next message, piece by piece. */
  streamText(args: StreamArgs, signal?: AbortSignal): AsyncIterable<string>;
  /** Returns a value that matches `schema`, or throws. */
  json<T>(args: JsonArgs<T>): Promise<T>;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: "refusal" | "unavailable" | "bad_output",
  ) {
    super(message);
  }
}
