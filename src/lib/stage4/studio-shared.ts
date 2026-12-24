/** Client-safe constants and helpers for the post studio (no node imports). */
// The first image plus 2 changes.
export const STUDIO_MAX_DRAFTS = 3;
export const STUDIO_MAX_PROMPT = 600;
/** Prefix of the candidate message recorded when a studio draft is submitted. */
export const STUDIO_TAG = "[Studio post]";

/** What the candidate sees for a studio submission; HR still gets the full prompt trail in the stored text. */
export function displayText(text: string): string {
  return text.startsWith(STUDIO_TAG) ? "Made this in the studio." : text;
}
