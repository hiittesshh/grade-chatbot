import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { AiError, MODEL, type AiClient, type JsonArgs, type StreamArgs } from "./types";

/**
 * The Claude API, with ANTHROPIC_API_KEY.
 * - Refusal fallbacks are on ("default"), so a declined turn is retried on a backup model.
 * - The system prompt and the conversation so far are cached between turns.
 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export function anthropicClient(): AiClient {
  const client = new Anthropic();

  return {
    name: "anthropic",

    async *streamText({ system, turns, note, effort, maxTokens }: StreamArgs, signal?: AbortSignal) {
      const messages: BetaMessageParam[] = turns.map((t, i) =>
        // Cache breakpoint on the latest candidate turn: next turn reads everything up to here from cache.
        i === turns.length - 1 && t.role === "user"
          ? { role: "user", content: [{ type: "text", text: t.text, cache_control: { type: "ephemeral" } }] }
          : { role: t.role, content: t.text },
      );
      // Per-turn operator note as a mid-conversation system message: candidates can't forge it.
      messages.push({ role: "system", content: note });

      const stream = client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: maxTokens,
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          messages,
          output_config: { effort },
          betas: [FALLBACK_BETA],
          fallbacks: "default",
        },
        { signal },
      );

      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal") throw new AiError("The model declined to answer this turn.", "refusal");
    },

    async json<T>({ system, prompt, schema, effort, maxTokens }: JsonArgs<T>): Promise<T> {
      const res = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: maxTokens,
        system,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort, format: betaZodOutputFormat(schema) },
        betas: [FALLBACK_BETA],
        fallbacks: "default",
      });
      if (res.stop_reason === "refusal") throw new AiError("The model declined to score this chat.", "refusal");
      if (res.parsed_output == null) throw new AiError("The model returned output that didn't match the schema.", "bad_output");
      return res.parsed_output as T;
    },
  };
}
