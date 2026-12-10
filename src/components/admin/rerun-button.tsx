"use client";

import { useActionState } from "react";
import { rerunEvaluationAction, type ActionState } from "@/app/admin/actions";
import { Button } from "@/components/ui";

export function RerunButton({ candidateId, label = "Run AI draft" }: { candidateId: string; label?: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(rerunEvaluationAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="candidateId" value={candidateId} />
      <Button type="submit" size="sm" variant="secondary" busy={pending} disabled={pending}>
        {pending ? "Drafting. This can take a minute." : label}
      </Button>
      {state.error && (
        <p role="alert" className="text-[13px] text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
