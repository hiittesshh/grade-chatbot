/** Shared by the server and the candidate screens: no server imports here. */
export const TIME_LIMIT_MIN = 15;
export const TIME_LIMIT_MS = TIME_LIMIT_MIN * 60_000;
/** A message sent just before zero may still arrive a little late. */
export const GRACE_MS = 15_000;
