"use client";

import Link from "next/link";
import { useOptimistic, useRef, useState, useTransition, type DragEvent } from "react";
import { moveStageAction } from "@/app/admin/actions";
import type { FunnelStep } from "@/lib/pipeline";
import { PIPELINE, STATUS_HELP, type PipelineStage } from "@/lib/statuses";
import { BandChip } from "./bits";
import { cx, relTime } from "./util";

export type BoardCard = {
  id: string;
  name: string;
  experience: string;
  status: PipelineStage;
  /** Ended under the old tab-switch rule; shown in Chat completed. */
  oldRule: boolean;
  enteredAt: string;
  score: number | null;
  scoreSource: "hr" | "ai" | null;
  band: { band: "advance" | "judgment" | "hold"; label: string } | null;
};

type Target = PipelineStage | "Selected" | "Rejected";
type Move = { id: string; to: Target };

const MIME = "application/x-grade-candidate";

export function Board({ cards, funnel }: { cards: BoardCard[]; funnel: FunnelStep[] }) {
  const [shown, applyMove] = useOptimistic(cards, (state: BoardCard[], m: Move) =>
    m.to === "Selected" || m.to === "Rejected"
      ? state.filter((c) => c.id !== m.id)
      : state.map((c) => (c.id === m.id ? { ...c, status: m.to as PipelineStage, oldRule: false, enteredAt: new Date().toISOString() } : c)),
  );
  const [, startTransition] = useTransition();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Target | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<BoardCard | null>(null);

  function move(card: BoardCard, to: Target, reason = "") {
    if (to === card.status && !card.oldRule) return;
    if (to === "Rejected" && !reason) {
      setRejecting(card);
      return;
    }
    startTransition(async () => {
      applyMove({ id: card.id, to });
      const r = await moveStageAction(card.id, to, reason);
      setNotice(r.error ? { tone: "error", text: r.error } : { tone: "ok", text: r.message ?? "Moved." });
    });
  }

  function dropProps(target: Target) {
    return {
      onDragOver: (e: DragEvent) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over !== target) setOver(target);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === target ? null : o));
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const id = e.dataTransfer.getData(MIME) || dragging;
        const card = shown.find((c) => c.id === id);
        setOver(null);
        setDragging(null);
        if (card) move(card, target);
      },
    };
  }

  const top = Math.max(1, funnel[0]?.reached ?? 0);

  return (
    <div className="space-y-3">
      <p role="status" aria-live="polite" className={cx("min-h-5 text-sm", notice?.tone === "error" ? "text-danger" : "text-ok")}>
        {notice?.text}
      </p>

      <div className="relative -mx-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        <div className="grid min-w-[1020px] grid-cols-5 gap-3">
          {PIPELINE.map((stage, i) => {
            const step = funnel[i];
            const inCol = shown.filter((c) => c.status === stage).sort((a, b) => b.enteredAt.localeCompare(a.enteredAt));
            const isOver = over === stage;
            return (
              <section key={stage} aria-labelledby={`col-${i}`} className="flex min-w-0 flex-col">
                {/* Funnel step: the bar's height is how many ever reached this stage, relative to the first. */}
                <div className="flex h-[92px] items-end" title={`${step.reached} reached ${stage}`}>
                  <div
                    className="flex w-full flex-col justify-end rounded-t-lg bg-brand-soft px-3 pb-2 pt-1.5 transition-[height] duration-500"
                    style={{ height: `${Math.max(34, (step.reached / top) * 92)}px` }}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xl font-semibold tabular-nums leading-none text-ink">{step.reached}</span>
                      {step.fromPrevious !== null && (
                        <span className="text-xs tabular-nums text-ink-2" title="Share of the previous stage that got here">
                          {step.fromPrevious}% moved on
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  {...dropProps(stage)}
                  className={cx(
                    "flex min-h-[420px] flex-1 flex-col rounded-b-lg border border-t-0 border-line bg-sunken transition-colors",
                    isOver && "bg-brand-soft ring-2 ring-inset ring-ink/40",
                  )}
                >
                  <header className="flex items-baseline justify-between gap-2 border-b border-line px-3 py-2.5">
                    <h2 id={`col-${i}`} className="text-sm font-semibold text-ink" title={STATUS_HELP[stage]}>
                      {stage}
                    </h2>
                    <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-ink-3" aria-label={`${inCol.length} here now`}>
                      {inCol.length} now
                    </span>
                  </header>
                  <ul className="flex flex-1 flex-col gap-2 p-2">
                    {inCol.map((c) => (
                      <CardItem
                        key={c.id}
                        card={c}
                        dragging={dragging === c.id}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(MIME, c.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDragging(c.id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                        onMove={(to) => move(c, to)}
                      />
                    ))}
                    {inCol.length === 0 && (
                      <li className="grid flex-1 place-items-center rounded-md border border-dashed border-line-strong px-3 py-8 text-center text-xs text-ink-3">
                        {i === 0 ? "Finished chats land here" : "Drop a card here"}
                      </li>
                    )}
                  </ul>
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* Outcomes float at the bottom of the screen while dragging, so a card can leave the board in one move. */}
      <div
        className={cx(
          "fixed bottom-4 left-1/2 z-20 grid w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-3 shadow-card transition-[opacity,translate] duration-200",
          dragging ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0",
        )}
        aria-hidden={!dragging}
      >
        <div
          {...dropProps("Selected")}
          className={cx(
            "rounded-lg border-2 border-dashed border-ok/40 py-4 text-center text-sm font-medium text-ok",
            over === "Selected" && "border-ok bg-ok-soft",
          )}
        >
          Drop to select (offer stage)
        </div>
        <div
          {...dropProps("Rejected")}
          className={cx(
            "rounded-lg border-2 border-dashed border-danger/40 py-4 text-center text-sm font-medium text-danger",
            over === "Rejected" && "border-danger bg-danger-soft",
          )}
        >
          Drop to reject
        </div>
      </div>

      {rejecting && (
        <RejectDialog
          name={rejecting.name}
          onCancel={() => setRejecting(null)}
          onConfirm={(reason) => {
            const card = rejecting;
            setRejecting(null);
            move(card, "Rejected", reason);
          }}
        />
      )}
    </div>
  );
}

function CardItem({
  card,
  dragging,
  onDragStart,
  onDragEnd,
  onMove,
}: {
  card: BoardCard;
  dragging: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
  onMove: (to: Target) => void;
}) {
  return (
    <li
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cx(
        "group relative cursor-grab rounded-md border border-line bg-surface p-3 shadow-card transition-[opacity,box-shadow] active:cursor-grabbing",
        dragging ? "opacity-40" : "hover:border-line-strong",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link href={`/admin/candidates/${card.id}`} className="min-w-0 truncate text-sm font-semibold text-ink hover:underline" draggable={false}>
          {card.name}
        </Link>
        {card.score !== null && (
          <span className="shrink-0 text-sm font-medium tabular-nums text-ink" title={card.scoreSource === "ai" ? "AI draft score" : "HR score"}>
            {card.score.toFixed(2)}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-xs text-ink-3">
        {card.experience} years · here {relTime(card.enteredAt).replace(/ ago$/, "")}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {card.band && <BandChip band={card.band.band} label={card.band.label} />}
          {card.oldRule && <span className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-bold text-warn">Old tab rule</span>}
        </div>
        <label className="sr-only" htmlFor={`move-${card.id}`}>
          Move {card.name} to
        </label>
        <select
          id={`move-${card.id}`}
          value=""
          onChange={(e) => e.target.value && onMove(e.target.value as Target)}
          className="h-7 cursor-pointer rounded border border-line-strong bg-surface px-1.5 text-xs text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
        >
          <option value="">Move to…</option>
          {PIPELINE.filter((s) => s !== card.status || card.oldRule).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          <option value="Selected">Selected</option>
          <option value="Rejected">Rejected</option>
        </select>
      </div>
    </li>
  );
}

function RejectDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  return (
    <dialog
      ref={(el) => {
        ref.current = el;
        if (el && !el.open) el.showModal();
      }}
      onCancel={onCancel}
      aria-labelledby="reject-title"
      className="m-auto w-[min(92vw,420px)] rounded-card border border-line bg-surface p-5 text-ink shadow-card backdrop:bg-ink/30"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onConfirm(reason.trim());
        }}
        className="space-y-3"
      >
        <h2 id="reject-title" className="text-base font-semibold">
          Reject {name}?
        </h2>
        <p className="text-sm text-ink-2">They stay in the candidate list with their chat. Add a one-line reason for the history.</p>
        <input
          autoFocus
          required
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Why? One line"
          aria-label="Reason"
          className="field h-9 py-0"
        />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn--quiet btn--sm" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn--danger btn--sm" disabled={!reason.trim()}>
            Reject
          </button>
        </div>
      </form>
    </dialog>
  );
}
