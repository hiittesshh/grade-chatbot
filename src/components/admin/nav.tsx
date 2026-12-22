"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/admin/pipeline", label: "Pipeline", match: (p: string) => p.startsWith("/admin/pipeline") },
  { href: "/admin", label: "Candidates", match: (p: string) => p === "/admin" || p.startsWith("/admin/candidates") },
  { href: "/admin/stage4", label: "Stage 4 chats", match: (p: string) => p.startsWith("/admin/stage4") },
];

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="g2-nav">
      {ITEMS.map((it) => {
        const active = it.match(pathname);
        return (
          <Link key={it.href} href={it.href} aria-current={active ? "page" : undefined}>
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
