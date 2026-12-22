/**
 * Who can speak in the chat. Most of the time it is the Grade assistant; in the role-play and objection steps the bot
 * speaks as other people, shown like a WhatsApp group (coloured sender name above the bubble, initial avatar).
 */
export type Speaker = { id: string; name: string; initial: string; color: string };

export const DEFAULT_SPEAKER = "assistant";

export const SPEAKERS: Speaker[] = [
  { id: "assistant", name: "Grade Capital", initial: "G", color: "#1b1b1e" },
  { id: "uncle", name: "Uncle (role-play)", initial: "U", color: "#9a5b13" },
  { id: "rohan", name: "Rohan, 24 (role-play)", initial: "R", color: "#2a7a5b" },
  { id: "compliance", name: "Compliance team", initial: "C", color: "#2f6f9f" },
  { id: "founder", name: "Founder", initial: "F", color: "#a8431a" },
  { id: "follower", name: "Instagram follower", initial: "I", color: "#7a3f9d" },
];

export const SPEAKER_IDS = SPEAKERS.map((s) => s.id);

export function normalizeSpeaker(id: string | null | undefined): string {
  return id && SPEAKER_IDS.includes(id) ? id : DEFAULT_SPEAKER;
}

export function speakerInfo(id: string | null | undefined): Speaker {
  return SPEAKERS.find((s) => s.id === id) ?? SPEAKERS[0];
}
