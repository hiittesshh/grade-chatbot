import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import { logoutAction } from "@/app/admin/actions";
import { NavLinks } from "@/components/admin/nav";
import { storageStatus } from "@/lib/storage-check";

export const metadata: Metadata = { title: "Grade HR", robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const storage = storageStatus();
  return (
    <div className="g2">
      <header className="g2-top">
        <div className="g2-top-in">
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- proxied Stage 2 HTML, not a Next page */}
          <a href="/s2/" className="g2-mark">
            <span className="g2-mark-name">Grade Capital</span>
            <span className="g2-mark-sub">Hiring</span>
          </a>
          <NavLinks />
          <div className="g2-user">
            <span className="hidden max-w-[16ch] truncate sm:inline">
              Signed in as <b>{session.reviewer}</b>
            </span>
            <form action={logoutAction}>
              <button type="submit" className="btn btn--secondary btn--sm">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      {!storage.persistent && (
        <div role="alert" className="g2-alert">
          <strong className="font-semibold">Candidate data will be lost on the next deploy.</strong> {storage.problem} Until it&rsquo;s fixed, use Export
          on the Candidates page to keep a copy.
        </div>
      )}
      <main className="g2-wrap">
        {children}
        <p className="g2-foot">Candidates outside India or scoring below 40 are marked rejected automatically. HR can change any decision.</p>
      </main>
    </div>
  );
}
