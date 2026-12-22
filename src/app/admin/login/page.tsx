import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand, Card } from "@/components/ui";
import { authConfigured, getSession } from "@/lib/auth";
import { LoginForm } from "@/components/admin/login-form";

export const metadata: Metadata = { title: "Sign in · Grade HR" };

export default async function LoginPage() {
  if (await getSession()) redirect("/admin");
  const configured = authConfigured();
  return (
    <main className="g2 grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex justify-center">
          <Brand suffix="Hiring" />
        </div>
        <Card className="p-7">
          <h1 className="text-ink" style={{ fontSize: 26 }}>Sign in to the hiring dashboard</h1>
          <p className="mt-1 text-sm text-ink-2">Your name is recorded on every score, note and status change.</p>
          {configured ? (
            <LoginForm />
          ) : (
            <div role="alert" className="mt-4 rounded-[7px] border border-warn/40 bg-warn-soft p-3 text-sm text-ink">
              <p className="font-bold">Sign-in is not set up yet.</p>
              <p className="mt-1 text-ink-2">
                Set <code className="font-mono text-[13px]">ADMIN_PASSWORD</code> and{" "}
                <code className="font-mono text-[13px]">SESSION_SECRET</code> (32+ random characters) in{" "}
                <code className="font-mono text-[13px]">.env.local</code>, then restart the server.
              </p>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
