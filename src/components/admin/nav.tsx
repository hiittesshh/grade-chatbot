"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// `plain` links go to the proxied Stage 2 (Python) pages: a normal <a>, no Next prefetch or client routing.
const ITEMS = [
  // Pipeline (/admin/pipeline) and Stage 1 chats (/admin/stage1, /admin/candidates/[id]) are hidden for now; the pages still work.
  // Candidates is the Stage 2 board (with its Board / Table / Add candidates / How we score sub-menu); /admin redirects there.
  { href: "/s2/", label: "Candidates", plain: true, match: (p: string) => p === "/admin" || p.startsWith("/admin/people") || (p.startsWith("/s2") && !p.startsWith("/s2/shortlisted") && !p.startsWith("/s2/settings")) },
  { href: "/s2/shortlisted", label: "Shortlisted", plain: true, match: (p: string) => p.startsWith("/s2/shortlisted") },
  { href: "/admin/stage4", label: "Stage 4 chats", plain: false, match: (p: string) => p.startsWith("/admin/stage4") },
  { href: "/s2/settings", label: "Settings", plain: true, match: (p: string) => p.startsWith("/s2/settings") },
];

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="g2-nav">
      {ITEMS.map((it) => {
        const current = it.match(pathname) ? "page" : undefined;
        return it.plain ? (
          <a key={it.href} href={it.href} aria-current={current}>
            {it.label}
          </a>
        ) : (
          <Link key={it.href} href={it.href} aria-current={current}>
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
