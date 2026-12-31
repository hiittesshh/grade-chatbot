/** Prefix of posts designed in the chat itself, before 31 Dec 2026. Kept so HR can still open those chats. */
export const STUDIO_TAG = "[Studio post]";

/** What the candidate sees for a studio submission; HR still gets the full prompt trail in the stored text. */
export function displayText(text: string): string {
  return text.startsWith(STUDIO_TAG) ? "Made this in the studio." : text;
}
