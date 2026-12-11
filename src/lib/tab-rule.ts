/**
 * The tab-switch rule, as pure functions so the server applies it and tests prove it.
 *
 * - Away for 2 seconds or more counts as a switch. Under 2 seconds is logged but not counted.
 * - Coming back after closing or reloading the page counts as one switch (we can't see the gap).
 * - 3 counted switches are allowed; the 4th ends the chat.
 */

export const GRACE_MS = 2000;
export const ALLOWED_SWITCHES = 3;

export type SwitchKind = "away" | "reopen";

export type SwitchEvent = {
  at: string; // ISO time the candidate came back (or reopened)
  kind: SwitchKind;
  /** How long they were away. Null for a reopen, where we can't know. */
  ms: number | null;
  counted: boolean;
};

export type SwitchVerdict = {
  event: SwitchEvent;
  /** Counted switches so far, including this one. */
  count: number;
  /** True when this switch is the one that ends the chat. */
  cancels: boolean;
  /** Text for the in-chat notice, or null when nothing should be shown. */
  notice: string | null;
};

export function isCounted(kind: SwitchKind, ms: number | null): boolean {
  if (kind === "reopen") return true;
  return typeof ms === "number" && ms >= GRACE_MS;
}

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s === 1 ? "1 second" : `${s} seconds`;
}

/**
 * Apply one switch to the running count. `priorCount` is how many counted switches
 * were already on record before this one.
 */
export function applySwitch(
  priorCount: number,
  kind: SwitchKind,
  ms: number | null,
  at = new Date().toISOString(),
  /** True while the interviewer is asking for a link: the switch is logged but never counted. */
  free = false,
): SwitchVerdict {
  const safeMs = typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const counted = !free && isCounted(kind, safeMs);
  const event: SwitchEvent = { at, kind, ms: kind === "reopen" ? null : safeMs, counted };
  if (!counted) return { event, count: priorCount, cancels: false, notice: null };

  const count = priorCount + 1;
  const cancels = count > ALLOWED_SWITCHES;
  const what = kind === "reopen" ? "You closed or reloaded this page" : `You left this page for ${seconds(safeMs ?? 0)}`;
  let notice: string;
  if (cancels) notice = "This chat has ended because you left the page more than 3 times. Thanks for your time.";
  else if (count === ALLOWED_SWITCHES) notice = `${what}. That's 3 of 3. Leaving again will end the chat.`;
  else notice = `${what}. That's ${count} of 3.`;
  return { event, count, cancels, notice };
}
