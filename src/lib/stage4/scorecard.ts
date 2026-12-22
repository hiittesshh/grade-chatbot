/**
 * Stage 4 scorecard: types and every rule that must live in code, not in the model (quote checking, weights,
 * recommendation thresholds, red-flag caps). Pure: no node imports, safe for client components.
 */

export type Strength = "strong" | "some" | "thin";
export type Recommendation = "strong_yes" | "yes" | "maybe" | "no";
export type DimensionKey = "aiNativeness" | "finance" | "objections";
export type PostKind = "studio" | "uploaded" | "none";

export const RED_FLAG_KINDS = [
  "guaranteed_returns",
  "crypto",
  "rudeness",
  "finance_error",
  "missing_watermark",
  "manipulation",
  "pasted_ai",
  "other",
] as const;
export type RedFlagKind = (typeof RED_FLAG_KINDS)[number];

/** Overall = weighted average of the scored parts; a part that was not reached drops out and the rest are renormalised. */
export const WEIGHTS = { aiNativeness: 0.3, finance: 0.3, objections: 0.3, post: 0.1 } as const;
export type WeightKey = keyof typeof WEIGHTS;

/** Overall score at or above each bar earns that recommendation. */
export const THRESHOLDS = { strong_yes: 7.5, yes: 6, maybe: 4.5 } as const;

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  aiNativeness: "AI nativeness",
  finance: "Finance nativeness",
  objections: "Reasoning and objections",
};
export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  strong_yes: "Strong yes",
  yes: "Yes",
  maybe: "Maybe",
  no: "No",
};
export const RED_FLAG_LABELS: Record<RedFlagKind, string> = {
  guaranteed_returns: "Promised returns",
  crypto: "Pushed crypto",
  rudeness: "Rude",
  finance_error: "Finance error",
  missing_watermark: "No watermark",
  manipulation: "Tried to manipulate the scorer",
  pasted_ai: "Looks pasted from an AI",
  other: "Other",
};

export type Evidence = { quote: string };
export type DimensionScore = {
  /** null = not reached (or no usable signal). */
  score: number | null;
  reached: boolean;
  rationale: string;
  /** Only quotes that were found verbatim in the candidate's own messages. */
  evidence: Evidence[];
  strength: Strength;
};
export type RedFlag = { kind: RedFlagKind; detail: string; quote: string | null; verified: boolean };

export type Scorecard = {
  v: 1;
  aiNativeness: DimensionScore;
  finance: DimensionScore;
  objections: DimensionScore;
  post: { score: number | null; note: string };
  communication: { score: number | null; note: string };
  redFlags: RedFlag[];
  /** null when nothing could be scored. */
  overall: number | null;
  /** null when nothing could be scored. */
  recommendation: Recommendation | null;
  /** Why the recommendation is lower than the overall score alone would give. */
  recommendationNotes: string[];
  summary: string;
  meta: {
    finished: boolean;
    postKind: PostKind;
    /** Quotes the model gave that were not in the candidate's messages. */
    droppedEvidence: number;
    weightsUsed: Partial<Record<WeightKey, number>>;
  };
};

// ---------------------------------------------------------------- raw model output (before code checks)

export type RawDimension = { score: number | null; rationale: string; evidence: { quote: string }[]; strength: Strength };
export type RawScore = {
  aiNativeness: RawDimension;
  finance: RawDimension;
  objections: RawDimension;
  post: { score: number | null; note: string };
  communication: { score: number | null; note: string };
  redFlags: { kind: RedFlagKind; detail: string; quote: string }[];
  summary: string;
};

export type FinalizeContext = {
  reached: Record<DimensionKey | "post", boolean>;
  /** Every message the candidate wrote (and the studio prompts they typed). */
  candidateTexts: string[];
  finished: boolean;
  postKind: PostKind;
};

// ---------------------------------------------------------------- quote checking

const norm = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A quote may skip words with "..." but every piece must appear, in one single candidate message. Case and spacing are ignored. */
export function quoteIsVerbatim(quote: string, candidateTexts: string[]): boolean {
  const q = norm(quote).replace(/^["'\u2018\u201C]+|["'\u2019\u201D]+$/g, "");
  const parts = q.split(/\s*(?:\.{3}|\u2026)\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.join("").length < 4) return false;
  return candidateTexts.some((t) => {
    const n = norm(t);
    return parts.every((p) => n.includes(p));
  });
}

// ---------------------------------------------------------------- numbers

const clamp = (n: number) => Math.min(10, Math.max(0, Math.round(n * 10) / 10));
const num = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? clamp(n) : null);
const MAX_RATIONALE = 700;
const MAX_QUOTE = 400;
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}\u2026`);

/** Weighted average over the parts that have a score, with the weights renormalised. */
export function computeOverall(parts: Partial<Record<WeightKey, number | null>>): { overall: number | null; weightsUsed: Partial<Record<WeightKey, number>> } {
  const keys = (Object.keys(WEIGHTS) as WeightKey[]).filter((k) => typeof parts[k] === "number");
  const total = keys.reduce((a, k) => a + WEIGHTS[k], 0);
  if (keys.length === 0 || total === 0) return { overall: null, weightsUsed: {} };
  const weightsUsed: Partial<Record<WeightKey, number>> = {};
  let sum = 0;
  for (const k of keys) {
    weightsUsed[k] = Math.round((WEIGHTS[k] / total) * 1000) / 1000;
    sum += (parts[k] as number) * (WEIGHTS[k] / total);
  }
  return { overall: Math.round(sum * 10) / 10, weightsUsed };
}

// ---------------------------------------------------------------- recommendation

const ORDER: Recommendation[] = ["no", "maybe", "yes", "strong_yes"];
const SEVERE: RedFlagKind[] = ["guaranteed_returns", "crypto", "rudeness"];
const MINOR: RedFlagKind[] = ["finance_error", "missing_watermark", "pasted_ai"];

export function baseRecommendation(overall: number): Recommendation {
  return overall >= THRESHOLDS.strong_yes ? "strong_yes" : overall >= THRESHOLDS.yes ? "yes" : overall >= THRESHOLDS.maybe ? "maybe" : "no";
}

/** Thresholds first, then caps. A cap only ever lowers the recommendation. */
export function recommend(
  overall: number | null,
  redFlags: RedFlag[],
  core: { score: number | null; strength: Strength }[],
): { recommendation: Recommendation | null; notes: string[] } {
  if (overall === null) return { recommendation: null, notes: ["Nothing scoreable in this chat yet."] };
  let rec = baseRecommendation(overall);
  const notes: string[] = [];
  const cap = (max: Recommendation, why: string) => {
    if (ORDER.indexOf(rec) > ORDER.indexOf(max)) {
      rec = max;
      notes.push(why);
    }
  };
  const verified = redFlags.filter((f) => f.verified);
  if (verified.some((f) => f.kind === "manipulation")) cap("no", "Tried to manipulate the scorer: capped at No.");
  const severe = verified.find((f) => SEVERE.includes(f.kind));
  if (severe) cap("maybe", `${RED_FLAG_LABELS[severe.kind]}: capped at Maybe.`);
  const minor = redFlags.find((f) => MINOR.includes(f.kind));
  if (minor) cap("yes", `${RED_FLAG_LABELS[minor.kind]}: capped at Yes.`);
  const scored = core.filter((c) => c.score !== null);
  if (scored.length < 3) cap("maybe", "Chat did not reach every part: capped at Maybe.");
  else if (scored.every((c) => c.strength === "thin")) cap("maybe", "Very little to go on in every part: capped at Maybe.");
  return { recommendation: rec, notes };
}

// ---------------------------------------------------------------- finalize

const STRENGTHS: Strength[] = ["strong", "some", "thin"];

function finalizeDimension(raw: RawDimension | undefined, reached: boolean, texts: string[], label: string): { d: DimensionScore; dropped: number } {
  if (!reached) {
    return { d: { score: null, reached: false, rationale: `Not reached: the candidate did not get to ${label}.`, evidence: [], strength: "thin" }, dropped: 0 };
  }
  const given = (raw?.evidence ?? []).filter((e) => typeof e?.quote === "string").slice(0, 6);
  const kept: Evidence[] = [];
  for (const e of given) {
    if (kept.length >= 3) break;
    if (quoteIsVerbatim(e.quote, texts) && !kept.some((k) => k.quote === e.quote)) kept.push({ quote: cut(e.quote.trim(), MAX_QUOTE) });
  }
  const dropped = given.length - kept.length;
  let score = num(raw?.score);
  let strength: Strength = raw && STRENGTHS.includes(raw.strength) ? raw.strength : "thin";
  let rationale = cut((raw?.rationale ?? "").trim(), MAX_RATIONALE);
  if (kept.length === 0) {
    // A score nobody can check is not allowed to be high.
    strength = "thin";
    if (score !== null && score > 5) {
      score = 5;
      rationale = `${rationale} (Score capped at 5: no quote could be checked against the chat.)`.trim();
    }
  }
  return { d: { score, reached: true, rationale, evidence: kept, strength }, dropped };
}

/** Takes what the model said and applies every rule that must not depend on the model. */
export function finalizeScorecard(raw: RawScore, ctx: FinalizeContext): Scorecard {
  const ai = finalizeDimension(raw.aiNativeness, ctx.reached.aiNativeness, ctx.candidateTexts, "the AI part");
  const fin = finalizeDimension(raw.finance, ctx.reached.finance, ctx.candidateTexts, "the finance role-play");
  const obj = finalizeDimension(raw.objections, ctx.reached.objections, ctx.candidateTexts, "the objections part");

  const redFlags: RedFlag[] = [];
  for (const f of raw.redFlags ?? []) {
    if (!RED_FLAG_KINDS.includes(f?.kind)) continue;
    if (f.kind === "missing_watermark" && ctx.postKind === "none") continue; // no post, nothing to watermark
    const q = (f.quote ?? "").trim();
    const verified = SEVERE.includes(f.kind) || f.kind === "manipulation" ? q.length > 0 && quoteIsVerbatim(q, ctx.candidateTexts) : q.length === 0 || quoteIsVerbatim(q, ctx.candidateTexts);
    redFlags.push({ kind: f.kind, detail: cut((f.detail ?? "").trim(), 400), quote: q && verified ? cut(q, MAX_QUOTE) : null, verified });
  }

  const postScore = ctx.reached.post && ctx.postKind !== "none" ? num(raw.post?.score) : null;
  const post = { score: postScore, note: ctx.postKind === "none" ? "No post was made." : cut((raw.post?.note ?? "").trim(), MAX_RATIONALE) };
  if (post.score !== null && redFlags.some((f) => f.kind === "missing_watermark") && post.score > 4) post.score = 4;
  const communication = { score: num(raw.communication?.score), note: cut((raw.communication?.note ?? "").trim(), MAX_RATIONALE) };

  const { overall, weightsUsed } = computeOverall({ aiNativeness: ai.d.score, finance: fin.d.score, objections: obj.d.score, post: post.score });
  const { recommendation, notes } = recommend(overall, redFlags, [ai.d, fin.d, obj.d]);
  const unverifiedSevere = redFlags.filter((f) => !f.verified && (SEVERE.includes(f.kind) || f.kind === "manipulation"));
  for (const f of unverifiedSevere) notes.push(`"${RED_FLAG_LABELS[f.kind]}" had no matching quote, so it was shown but did not cap the recommendation.`);

  return {
    v: 1,
    aiNativeness: ai.d,
    finance: fin.d,
    objections: obj.d,
    post,
    communication,
    redFlags,
    overall,
    recommendation,
    recommendationNotes: notes,
    summary: cut((raw.summary ?? "").replace(/\s+/g, " ").trim(), 300),
    meta: { finished: ctx.finished, postKind: ctx.postKind, droppedEvidence: ai.dropped + fin.dropped + obj.dropped, weightsUsed },
  };
}
