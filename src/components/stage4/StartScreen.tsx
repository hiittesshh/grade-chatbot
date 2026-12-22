"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { GradeMark } from "@/components/chat/GradeLogo";

export function StartScreen() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/s4/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? "Something went wrong. Please try again.");
      router.push(`/s4/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  const field =
    "w-full rounded-field border border-rule bg-paper px-3 py-2.5 text-md text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/30";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-[#1b1b1e]">
          <GradeMark size={34} />
        </span>
        <h1 className="text-xl font-semibold tracking-display text-ink">Grade Capital</h1>
        <p className="text-md text-ink-2">Chat with Grade&apos;s hiring team, takes about 10 minutes.</p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4 rounded-card border border-rule bg-paper p-5 shadow-card">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          Your name
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          Email
          <input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !name.trim() || !email.trim()}
          className="rounded-field bg-accent px-4 py-2.5 text-md font-medium text-accent-ink transition-opacity hover:bg-accent-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
        >
          {busy ? "Starting\u2026" : "Start"}
        </button>
      </form>
    </main>
  );
}
