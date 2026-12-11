import type { Metadata } from "next";
import { BrandMark } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { logoutAction } from "@/app/admin/actions";
import { NavLinks } from "@/components/admin/nav";
import { storageStatus } from "@/lib/storage-check";

export const metadata: Metadata = { title: "Grade HR", robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const storage = storageStatus();
  return (
    <div className="min-h-screen lg:flex">
      <aside className="flex items-center gap-4 border-b border-line bg-sidebar px-4 py-3 lg:sticky lg:top-0 lg:h-screen lg:w-56 lg:shrink-0 lg:flex-col lg:items-stretch lg:gap-6 lg:border-b-0 lg:border-r lg:px-3 lg:py-4">
        <div className="flex h-6 items-center gap-2.5 lg:px-2">
          <BrandMark size={24} />
          <span className="text-[15px] font-semibold tracking-tight text-ink">Grade</span>
          <span className="rounded-full bg-paper-3 px-2 py-0.5 text-xs text-ink-2">HR</span>
        </div>
        <NavLinks />
        <p className="mt-auto hidden px-2 text-xs leading-relaxed text-sidebar-ink/70 lg:block">
          Scores are advisory. HR decides; nothing is ever rejected automatically.
        </p>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex h-14 items-center justify-end gap-3 border-b border-line bg-surface px-4 sm:px-6">
          <span className="truncate text-sm text-ink-2">
            Signed in as <span className="font-bold text-ink">{session.reviewer}</span>
          </span>
          <form action={logoutAction}>
            <button
              type="submit"
              className="btn btn--secondary btn--sm"
            >
              Sign out
            </button>
          </form>
        </header>
        {!storage.persistent && (
          <div role="alert" className="border-b border-danger/30 bg-danger-soft px-4 py-3 text-sm text-ink sm:px-6">
            <strong className="font-semibold">Candidate data will be lost on the next deploy.</strong> {storage.problem} Until it&rsquo;s fixed, use Export
            on the Candidates page to keep a copy.
          </div>
        )}
        <main className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
