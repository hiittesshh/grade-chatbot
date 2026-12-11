"use client";

import { useActionState, useState } from "react";
import { changeStatusAction, type ActionState } from "@/app/admin/actions";
import { Button, inputClass } from "@/components/ui";
import { HR_STATUSES, STATUSES, type Status } from "@/lib/statuses";

/**
 * One place to move a candidate: pick the stage, add a reason only when rejecting, save.
 * Shortlist and Reject are one-click shortcuts into the same form.
 */
export function StatusControls({ candidateId, current }: { candidateId: string; current: Status }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(changeStatusAction, {});
  const [next, setNext] = useState<Status>(current);
  const changed = next !== current;
  const rejecting = next === "Rejected" && changed;
  const early = current === "Chat completed" || current === "Cancelled: tab switching";
  // "In progress" is set by the chat, so it only shows while it is the current stage.
  const options = current === "In progress" ? STATUSES : HR_STATUSES;

  return (
    <form action={action} className="space-y-2.5" aria-busy={pending}>
      <input type="hidden" name="candidateId" value={candidateId} />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="move-status" className="sr-only">
          Stage
        </label>
        <select
          id="move-status"
          name="status"
          value={next}
          onChange={(e) => setNext(e.target.value as Status)}
          className={`${inputClass} h-9 w-auto min-w-[12rem] py-0`}
        >
          {options.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {changed ? (
          <>
            <Button type="submit" size="sm" variant={rejecting ? "danger" : "primary"} busy={pending}>
              {rejecting ? "Reject" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNext(current)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {early && (
              <Button type="button" size="sm" onClick={() => setNext("Screening call done")}>
                Screening call done
              </Button>
            )}
            {current !== "Rejected" && (
              <Button type="button" size="sm" variant="secondary" onClick={() => setNext("Rejected")}>
                Reject
              </Button>
            )}
          </>
        )}
      </div>
      {changed && (
        <input
          key={next}
          name="reason"
          maxLength={300}
          required={rejecting}
          autoFocus
          placeholder={rejecting ? "Why? One line, required" : "Note for the history (optional)"}
          aria-label="Reason"
          className={`${inputClass} h-9 py-0`}
        />
      )}
      {state.error && (
        <p role="alert" className="text-[13px] text-danger">
          {state.error}
        </p>
      )}
      {state.ok && !pending && !changed && (
        <p role="status" className="text-[13px] text-ok">
          {state.message}
        </p>
      )}
    </form>
  );
}
