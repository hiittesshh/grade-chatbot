/**
 * The tab-switch rule, as pure functions so the server applies it and tests prove it.
 *
 * Switches are recorded for HR only. The candidate is told before the chat that switching is
 * recorded, but never sees a counter or a warning, and a switch never ends the chat.
 * - Away for 2 seconds or more counts as a switch. Under 2 seconds is logged but not counted.
 * - Coming back after closing or reloading the page counts as one switch (we can't see the gap).
 * - While the interviewer is asking for a link, switches are logged but not counted.
 */

export const GRACE_MS = 2000;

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
};

export function isCounted(kind: SwitchKind, ms: number | null): boolean {
  if (kind === "reopen") return true;
  return typeof ms === "number" && ms >= GRACE_MS;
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
  return { event, count: counted ? priorCount + 1 : priorCount };
}

/** Why a logged switch wasn't counted, for the HR view. */
export function notCountedReason(e: SwitchEvent): string {
  if (e.kind === "away" && typeof e.ms === "number" && e.ms < GRACE_MS) return "under 2s";
  return "while fetching a link";
}
