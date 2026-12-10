"use client";

import { useActionState } from "react";
import { addNoteAction, type ActionState } from "@/app/admin/actions";
import { Button, inputClass } from "@/components/ui";

export function NoteForm({ candidateId }: { candidateId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addNoteAction, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="space-y-2">
      <input type="hidden" name="candidateId" value={candidateId} />
      <label htmlFor="note-body" className="sr-only">
        Internal note
      </label>
      <textarea
        id="note-body"
        name="body"
        rows={3}
        maxLength={2000}
        required
        placeholder="Add an internal note (visible to HR only)"
        className={inputClass}
      />
      {state.error && (
        <p role="alert" className="text-[13px] text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Adding…" : "Add note"}
      </Button>
    </form>
  );
}
