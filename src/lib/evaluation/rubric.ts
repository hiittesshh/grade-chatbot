/**
 * INTERNAL ONLY. Never import this from candidate-facing components.
 * The approved Round 1 scoring framework: weights, 1–4 anchors, decision bands.
 */

export const CRITERIA = [
  {
    key: "reasoning",
    label: "Reasoning & human behaviour",
    short: "Reasoning",
    weight: 0.35,
    sources:
      "Mainly the objection-handling topic (the celebrity saying property and gold beat stocks): do they understand why people believe that, and answer the person, not just the claim? Also how they reason in the uncle message and the ad plan",
    anchors: {
      1: "Takes things at face value, or just argues back with generic lines",
      2: "Sensible but predictable (“stocks give better returns”, “diversify”)",
      3: "Understands why people trust property and gold (feel safe, tangible, family habit) and answers that, not just the claim",
      4: "Reframes it; meets them halfway in a way that disarms the objection, an angle we hadn't considered, said briefly",
    },
  },
  {
    key: "ai",
    label: "AI-native capability",
    short: "AI",
    weight: 0.25,
    sources: "The AI topic: how they'd make a 30-second ad for an investing company (Groww) tonight with no budget and no camera (tools, steps), and any link to similar work",
    anchors: {
      1: "No real plan, or no AI in it (“I'd hire someone”, “use Canva templates”)",
      2: "Names a tool or two (“use ChatGPT and some AI video app”) without a workable flow",
      3: "A believable, step-by-step AI workflow (script, voice, visuals, edit) they could really finish tonight",
      4: "A sharp workflow plus proof they've done it: a link to similar work (to verify on the HR call)",
    },
  },
  {
    key: "growth",
    label: "Growth hacking & creativity",
    short: "Growth",
    weight: 0.2,
    sources:
      "The creative ideas in the objection-handling answer (how they'd respond publicly, any unconventional move) and the idea behind their 30-second ad (the hook, not the tools)",
    anchors: {
      1: "No idea of their own, or a plain argument / standard ad",
      2: "An obvious move (“post a reel with facts”, “show returns comparison”)",
      3: "A clear, fresh angle that would make people stop and listen",
      4: "An unconventional, clever play that turns the moment into attention for Grade (humour, timing, the critic's own audience), cheap to run",
    },
  },
  {
    key: "finance",
    label: "Finance & investing curiosity",
    short: "Finance",
    weight: 0.2,
    sources:
      "The finance topic: whether they've worked in finance or are into investing, and (if yes) their one WhatsApp message convincing an uncle his FD is quietly losing money",
    anchors: {
      1: "Not into finance (said no), or can't explain why an FD loses value",
      2: "The right idea, said vaguely (“FD returns are low”)",
      3: "Explains real return in plain words: inflation beats the FD rate, and tax on the interest",
      4: "Correct and genuinely persuasive in uncle language: respects his wish for safety, uses a relatable example, promises no returns",
    },
  },
] as const;

export type CriterionKey = (typeof CRITERIA)[number]["key"];
export type CriterionScores = Record<CriterionKey, number>;
export const CRITERION_KEYS = CRITERIA.map((c) => c.key) as CriterionKey[];

/** Per-topic guidance for the AI scorer and for HR, carried over from Round 1. */
export const REVIEWER_GUIDE = {
  finance: {
    strong: "The uncle message gets real return right (inflation, tax on interest) in words an uncle would accept, without scaring him or promising returns.",
    redFlags:
      "Confident factual errors; promising returns (“stocks will double your money”); talking down to the uncle; jargon only. Saying no to finance is not a red flag on its own.",
    probe: "Your uncle replies: “But FD mein paisa doobta toh nahi na?” What do you say?",
  },
  ai: {
    strong: "A workflow they could actually run tonight (named tools, clear steps), matched by a link to something similar they've made.",
    redFlags: "Only tool names with no steps; a plan that needs a camera, budget or a team; big claims with nothing to show (probe, don't reject).",
    probe: "Share your screen and make the first 5 seconds of that ad now, with the tools you named.",
  },
  growth: {
    strong:
      "In the objection answer: understands why people trust property and gold, answers the person rather than the claim, and has a creative, cheap way to turn the moment into attention.",
    redFlags:
      "Attacking or mocking the celebrity; just quoting return numbers; a generic “post facts on Instagram”; anything that would be a compliance risk (promising returns).",
    probe: "Their fans flood the comments agreeing with them. What's your next move?",
  },
} as const;

export function weightedScore(s: Partial<CriterionScores>): number | null {
  if (CRITERIA.some((c) => typeof s[c.key] !== "number")) return null;
  const total = CRITERIA.reduce((sum, c) => sum + (s[c.key] as number) * c.weight, 0);
  return Math.round(total * 100) / 100;
}

export type Band = "advance" | "judgment" | "hold";
export type Recommendation = { band: Band; label: string; reason: string };

/** Decision guide. Advice only: HR makes every final call; nothing is rejected automatically. */
export function recommend(s: Partial<CriterionScores>): Recommendation | null {
  const w = weightedScore(s);
  if (w === null) return null;
  const spike = (["reasoning", "ai", "growth"] as const).find((k) => s[k] === 4);
  if (spike) {
    const c = CRITERIA.find((c) => c.key === spike)!;
    return { band: "advance", label: "Advance to HR call", reason: `A 4 in ${c.short}: advance whatever the total` };
  }
  if (w >= 2.75) return { band: "advance", label: "Advance to HR call", reason: `Weighted ${w.toFixed(2)} is 2.75 or more` };
  if (w >= 2.25) return { band: "judgment", label: "HR judgment", reason: `Weighted ${w.toFixed(2)} is between 2.25 and 2.74` };
  return { band: "hold", label: "Hold", reason: `Weighted ${w.toFixed(2)} is below 2.25. A person still decides.` };
}
