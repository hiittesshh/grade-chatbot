import { END_MARKER, NEXT_MARKER, TOPICS } from "../interview/script";
import type { AiClient, JsonArgs, StreamArgs } from "./types";

/**
 * A predictable stand-in for tests and browser scripts (AI_PROVIDER=fake). Costs nothing.
 * It follows the system note: asks one follow-up per topic, then moves on.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeReply(note: string, turns: StreamArgs["turns"]): string {
  const name = /first name: ([^.\n]+)\./.exec(note)?.[1] ?? "there";
  // Like the real model, it sometimes writes a note outside the tags; the engine must hide it.
  const msg = (text: string) => `Note to self: keep it short.\n<message>${text}</message>`;
  if (/Close the conversation in this message/.test(note)) {
    return `${msg(`Thanks so much for your time, ${name}. Our team will read this and get in touch by email. All the best!`)}\n${END_MARKER}`;
  }
  const move = /Move on in this message.*main question of topic (\d+)/.exec(note);
  if (move) return `${msg(`Got it! ${TOPICS[Number(move[1]) - 1].opener}`)}\n${NEXT_MARKER}`;
  if (turns.length === 1) {
    return msg(`Hi ${name}, thanks for applying to Grade! I'm Grade's hiring assistant, and I'd love to get to know you a bit. ${TOPICS[0].opener}`);
  }
  // It always takes its one follow-up, so tests exercise the server's topic limits.
  return msg("Makes sense. What's one example?");
}

export function fakeClient(opts: { delayMs?: number } = {}): AiClient {
  const delay = opts.delayMs ?? Number(process.env.FAKE_AI_DELAY_MS ?? 25);
  return {
    name: "fake",
    async *streamText({ note, turns }: StreamArgs) {
      const words = fakeReply(note, turns).split(/(?<= )/);
      for (const w of words) {
        if (delay) await sleep(delay);
        yield w;
      }
    },
    async json<T>({ prompt, schema }: JsonArgs<T>): Promise<T> {
      // Quote the candidate's first real message so the quote check passes.
      const quote = /<message from="candidate">\n([^\n]+)\n/.exec(prompt)?.[1]?.slice(0, 80) ?? "";
      const criterion = (score: number) => ({
        score,
        evidence: quote ? [quote] : [],
        rationale: "Fake scorer: fixed scores for testing.",
        confidence: "low" as const,
      });
      return schema.parse({
        criteria: { reasoning: criterion(3), ai: criterion(2), growth: criterion(3), finance: criterion(2) },
        flags: ["Fake scorer output, for testing only"],
        hrQuestions: ["Fake question for the HR call?"],
        summary: "Fake summary for testing.",
      });
    },
  };
}
