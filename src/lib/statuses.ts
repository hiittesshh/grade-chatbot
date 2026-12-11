export const STATUSES = [
  "In progress",
  "Chat completed",
  "Cancelled: tab switching",
  "Screening call done",
  "Interview / walkthrough",
  "Shortlisted",
  "Founder meeting",
  "Selected",
  "Rejected",
] as const;

export type Status = (typeof STATUSES)[number];

/** The five pipeline columns, in order. "Chat completed" is filled by the chat itself. */
export const PIPELINE = ["Chat completed", "Screening call done", "Interview / walkthrough", "Shortlisted", "Founder meeting"] as const;
export type PipelineStage = (typeof PIPELINE)[number];

/** Stages HR can move a candidate to by hand. */
export const HR_STATUSES = STATUSES.filter((s) => s !== "In progress");

/** Stage names used before the pipeline existed, and what they became. */
export const LEGACY_STATUS: Record<string, Status> = {
  "HR Conversation": "Screening call done",
  "Assignment Sent": "Interview / walkthrough",
  "Assignment Submitted": "Interview / walkthrough",
};

export const STATUS_STYLE: Record<Status, string> = {
  "In progress": "bg-surface text-muted ring-line-strong",
  "Chat completed": "bg-surface text-ink ring-ink/25",
  "Cancelled: tab switching": "bg-warn-soft text-warn ring-warn/25",
  "Screening call done": "bg-brand-soft text-ink ring-ink/15",
  "Interview / walkthrough": "bg-brand-soft text-ink ring-ink/15",
  Shortlisted: "bg-brand-soft text-ink ring-ink/15",
  "Founder meeting": "bg-brand-soft text-ink ring-ink/15",
  Selected: "bg-ok-soft text-ok ring-ok/25",
  Rejected: "bg-danger-soft text-danger ring-danger/20",
};

export const STATUS_HELP: Record<Status, string> = {
  "In progress": "Chat started, not finished yet",
  "Chat completed": "Finished the chat; waiting for HR",
  "Cancelled: tab switching": "Ended under an older tab-switch rule",
  "Screening call done": "First call with HR done",
  "Interview / walkthrough": "Interview or work walkthrough",
  Shortlisted: "Strong candidate, going to the founders",
  "Founder meeting": "Meeting with the founders",
  Selected: "Offer stage",
  Rejected: "Declined (a reason is required)",
};
