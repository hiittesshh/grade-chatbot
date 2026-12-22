"use client";

/**
 * Shared primitives for the candidate site and the HR dashboard.
 * Recipes for every state live in globals.css (.btn, .chip, .field, .check, .link).
 * Extend here (don't fork) so both sides stay one product.
 */

import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/** Compact mark for tight spots (collapsed sidebars): the G of the wordmark. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-grid place-items-center rounded-[7px] bg-ink font-semibold leading-none text-paper"
      style={{ width: size, height: size, fontSize: size * 0.55 }}
    >
      G
    </span>
  );
}

/** The wordmark: serif "Grade Capital" with a muted suffix, as in the Stage 2 hiring dashboard header. */
export function Brand({ suffix }: { suffix?: string }) {
  return (
    <span className="inline-flex items-baseline gap-2.5">
      <span className="font-serif text-[19px] font-semibold leading-none tracking-tight text-ink">Grade Capital</span>
      {suffix && <span className="border-l border-line-strong pl-2.5 text-[13px] leading-none text-muted">{suffix}</span>}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  busy?: boolean;
};

export function Button({ variant = "primary", size = "md", busy, className, children, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      aria-busy={busy || undefined}
      className={cx(
        "btn",
        variant === "primary" && "btn--primary",
        variant === "secondary" && "btn--secondary",
        variant === "ghost" && "btn--quiet",
        variant === "danger" && "btn--danger",
        size === "sm" && "btn--sm",
        size === "lg" && "btn--lg",
        className,
      )}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className="keep-motion animate-spin-slow">
      <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth="1.8" />
      <path d="M12.5 7A5.5 5.5 0 0 0 7 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** A white panel with a hairline and the faintest shadow. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-card border border-rule bg-paper shadow-card", className)}>{children}</div>;
}

export function Tick() {
  return (
    <svg className="chip__tick" viewBox="0 0 12 12" aria-hidden>
      <path d="M2.5 6.2 5 8.6l4.6-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A single selectable pill. Use inside PillGroup or on its own as a toggle. */
export function Pill({
  selected,
  onClick,
  children,
  size = "md",
  disabled,
  role = "radio",
}: {
  role?: "radio" | "checkbox";
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  size?: "sm" | "md";
  disabled?: boolean;
}) {
  return (
    <button type="button" role={role} aria-checked={selected} disabled={disabled} onClick={onClick} className={cx("chip", size === "md" && "chip--lg")}>
      {selected && <Tick />}
      {children}
    </button>
  );
}

/** Single- or multi-select pill row. */
export function PillGroup<T extends string>({
  options,
  value,
  onChange,
  multiple,
  label,
  size,
}: {
  options: readonly T[];
  value: T | T[] | null;
  onChange: (v: T | T[]) => void;
  multiple?: boolean;
  label: string;
  size?: "sm" | "md";
}) {
  const selected = (o: T) => (Array.isArray(value) ? value.includes(o) : value === o);
  return (
    <div role={multiple ? "group" : "radiogroup"} aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <Pill
          key={o}
          size={size}
          role={multiple ? "checkbox" : "radio"}
          selected={selected(o)}
          onClick={() => {
            if (multiple) {
              const arr = Array.isArray(value) ? value : [];
              onChange(arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o]);
            } else onChange(o);
          }}
        >
          {o}
        </Pill>
      ))}
    </div>
  );
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", className)}>{children}</span>;
}

/** Text inputs, textareas and selects: the square Hedgerow field (see .field in globals.css). */
export const inputClass = "field";
