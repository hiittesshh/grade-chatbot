"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./util";

const ITEMS = [
  { href: "/admin/pipeline", label: "Pipeline", match: (p: string) => p.startsWith("/admin/pipeline") },
  { href: "/admin", label: "Candidates", match: (p: string) => p === "/admin" || p.startsWith("/admin/candidates") },
];

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 lg:flex-col">
      {ITEMS.map((it) => {
        const active = it.match(pathname);
        return (
          <Link
            key={it.href}
            href={it.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "rounded-full px-3 py-2 text-sm font-medium transition-colors",
              active ? "bg-brand-soft text-brand" : "text-sidebar-ink hover:bg-paper-3 hover:text-ink",
            )}
          >
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
