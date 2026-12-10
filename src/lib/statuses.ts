export const STATUSES = [
  "In progress",
  "Chat completed",
  "Cancelled: tab switching",
  "Shortlisted",
  "HR Conversation",
  "Assignment Sent",
  "Assignment Submitted",
  "Selected",
  "Rejected",
] as const;

export type Status = (typeof STATUSES)[number];

/** Stages HR can move a candidate to by hand. The first three are set by the chat itself. */
export const HR_STATUSES = STATUSES.filter((s) => s !== "In progress");

export const STATUS_STYLE: Record<Status, string> = {
  "In progress": "bg-surface text-muted ring-line-strong",
  "Chat completed": "bg-surface text-ink ring-ink/25",
  "Cancelled: tab switching": "bg-warn-soft text-warn ring-warn/25",
  Shortlisted: "bg-brand-soft text-ink ring-ink/15",
  "HR Conversation": "bg-brand-soft text-ink ring-ink/15",
  "Assignment Sent": "bg-brand-soft text-ink ring-ink/15",
  "Assignment Submitted": "bg-brand-soft text-ink ring-ink/15",
  Selected: "bg-ok-soft text-ok ring-ok/25",
  Rejected: "bg-danger-soft text-danger ring-danger/20",
};

export const STATUS_HELP: Record<Status, string> = {
  "In progress": "Chat started, not finished yet",
  "Chat completed": "Finished the chat; waiting for HR",
  "Cancelled: tab switching": "The chat ended after a 4th counted tab switch",
  Shortlisted: "Chosen for the HR conversation",
  "HR Conversation": "Round 2 call scheduled or done",
  "Assignment Sent": "Round 3 assignment sent",
  "Assignment Submitted": "Round 3 assignment received",
  Selected: "Offer stage",
  Rejected: "Declined (a reason is required)",
};
