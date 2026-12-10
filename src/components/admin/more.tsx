import type { ReactNode } from "react";

/** A collapsible section, closed by default. */
export function More({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="group px-5" open={open}>
      <summary className="flex cursor-pointer list-none items-center justify-between py-3 text-sm font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        {title}
        <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="transition-transform group-open:rotate-180">
          <path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}
