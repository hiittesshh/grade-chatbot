import { Badge } from "@/components/ui";
import { STATUS_STYLE, type Status } from "@/lib/statuses";
import { cx } from "./util";

export function StatusBadge({ status }: { status: Status }) {
  return <Badge className={STATUS_STYLE[status]}>{status}</Badge>;
}

const SCORE_STYLE: Record<number, string> = {
  1: "bg-danger-soft text-danger",
  2: "bg-warn-soft text-warn",
  3: "bg-brand-soft text-brand",
  4: "bg-ok-soft text-ok",
};

/** Tiny labelled criterion score (e.g. R 3). Accepts averages; colours by rounded value. */
export function MiniScore({ label, value, title }: { label: string; value: number | undefined; title: string }) {
  const style = value === undefined ? "bg-sunken text-ink-3" : SCORE_STYLE[Math.min(4, Math.max(1, Math.round(value)))];
  return (
    <span
      title={title}
      className={cx("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums", style)}
    >
      <span className="opacity-70">{label}</span>
      {value === undefined ? "–" : Number.isInteger(value) ? value : value.toFixed(1)}
    </span>
  );
}

const BAND_STYLE = {
  advance: "bg-ok-soft text-ok",
  judgment: "bg-warn-soft text-warn",
  hold: "bg-danger-soft text-danger",
} as const;

export function BandChip({ band, label }: { band: keyof typeof BAND_STYLE; label: string }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", BAND_STYLE[band])}>{label}</span>;
}

export function FlagChip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-bold text-warn ring-1 ring-inset ring-warn/30"
    >
      {children}
    </span>
  );
}

export function ExternalLink({ href, label }: { href: string; label?: string }) {
  // Only http(s) links are rendered as anchors; anything else stays plain text.
  let safe: URL | null = null;
  try {
    const u = new URL(href);
    if (u.protocol === "http:" || u.protocol === "https:") safe = u;
  } catch {}
  if (!safe) return <span className="break-all text-ink-2">{href}</span>;
  return (
    <a
      href={safe.toString()}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="inline-flex max-w-full items-center gap-1 font-bold text-brand hover:underline"
    >
      <span className="truncate">{label ?? safe.hostname.replace(/^www\./, "")}</span>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
        <path d="M5 2H2.5v7.5H10V7M7 2h3v3M10 2 5.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
