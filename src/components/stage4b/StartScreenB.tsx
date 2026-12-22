"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { TopBar } from "./Parts";

export function StartScreenB() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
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
      router.push(`/s4b/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar />
      <main className="b-wrap">
        <div className="b-head">
          <h1>Chat with Grade&apos;s hiring team</h1>
          <p>A relaxed conversation that takes about 10 minutes.</p>
        </div>
        <form className="b-card" onSubmit={submit}>
          <h2 className="b-card-h">Before you start</h2>
          <ul className="b-list">
            <li>You&apos;ll chat with Grade&apos;s AI assistant. Our team reads every conversation.</li>
            <li>You&apos;ll make one quick post with your own AI tools and upload it here.</li>
            <li>Type your own answers, in your own words. There are no trick questions.</li>
          </ul>
          <label className="b-field">
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
          </label>
          <label className="b-field">
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </label>
          <label className="b-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>I agree to Grade storing and reviewing this chat and my post for this hiring process.</span>
          </label>
          {error && (
            <p role="alert" className="b-err">
              {error}
            </p>
          )}
          <button type="submit" className="b-btn b-btn-primary" disabled={busy || !consent || !name.trim() || !email.trim()}>
            {busy ? "Starting\u2026" : "Start the chat"}
          </button>
        </form>
        <p style={{ marginTop: 14 }}>
          <Link className="b-link" href="/s4">Switch to classic view</Link>
        </p>
      </main>
    </>
  );
}
