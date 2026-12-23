"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Wordmark } from "@/components/chat/DetailsScreen";

// Same look as the earlier candidate start page (theme-calm.css), asking only what Stage 4 needs.
type Form = { name: string; phone: string; email: string; consent: boolean };
const EMPTY: Form = { name: "", phone: "", email: "", consent: false };

const CONSENT = "I agree to Grade storing and reviewing this chat and my post for this hiring process.";
const BEFORE_YOU_START = [
  "You'll chat with Grade's AI assistant for about 10 minutes. Our team reads every conversation.",
  "You'll make one quick Instagram post, in our simple studio or with your own tools.",
  "Type your own answers, in your own words. There are no trick questions.",
];

/** Same rules as /api/s4/sessions, checked here first so errors show at once. */
function check(f: Form): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {};
  if (f.name.trim().length < 2) e.name = "Enter your name";
  if (!/^[6-9]\d{9}$/.test(f.phone)) e.phone = "Enter 10 digits";
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = "Enter a valid email";
  if (!f.consent) e.consent = "Please agree to continue";
  return e;
}

export function StartScreenB() {
  const router = useRouter();
  const [f, setF] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const problems = check(f);

  const set = (patch: Partial<Form>) => {
    setF((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(patch) as (keyof Form)[]) delete next[k];
      return next;
    });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const found = check(f);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`f-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await fetch("/api/s4/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), phone: f.phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? "Something went wrong. Please try again.");
      router.push(`/s4b/${data.id}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "We couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="calm" data-theme="calm">
      <header className="details-top">
        <div className="details-top__in">
          <Wordmark />
        </div>
      </header>

      <main className="flex-1">
        <form onSubmit={submit} noValidate className="details">
          <div className="details__intro">
            <h1 className="display details__title">Before we chat, a little about you.</h1>
            <p className="details__lede">Just the basics, so our team knows who they&rsquo;re talking to.</p>
          </div>

          <section className="details__rules" aria-labelledby="start-h">
            <h2 id="start-h" className="label rules__title">Before you start</h2>
            <ul className="rules">
              {BEFORE_YOU_START.map((line, i) => (
                <li key={line} className="rule">
                  <span className="rule__icon" aria-hidden>
                    {RULE_ICONS[i]}
                  </span>
                  <span className="rule__text">{line}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="details__form sheet">
            <div className="pair">
              <Field id="f-name" label="Full name" error={errors.name} valid={!problems.name}>
                <input id="f-name" className="field" autoComplete="name" maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!errors.name || undefined} aria-describedby={errors.name ? "f-name-err" : undefined} />
              </Field>
              <Field id="f-phone" label="Mobile" error={errors.phone} valid={!problems.phone} bare>
                <div className="phone">
                  <span className="phone__cc">+91</span>
                  <span className="fieldwrap">
                    <input
                      id="f-phone"
                      className="field"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder="10 digits"
                      value={f.phone}
                      onChange={(e) => set({ phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                      aria-invalid={!!errors.phone || undefined}
                      aria-describedby={errors.phone ? "f-phone-err" : undefined}
                    />
                    {!problems.phone && <ValidMark />}
                  </span>
                </div>
              </Field>
            </div>
            <Field id="f-email" label="Email" error={errors.email} valid={!problems.email}>
              <input id="f-email" type="email" inputMode="email" className="field" autoComplete="email" maxLength={200} value={f.email} onChange={(e) => set({ email: e.target.value })} aria-invalid={!!errors.email || undefined} aria-describedby={errors.email ? "f-email-err" : undefined} />
            </Field>

            <div className="ticks">
              <label htmlFor="f-consent" className="tickrow">
                <input id="f-consent" type="checkbox" className="check" checked={f.consent} onChange={(e) => set({ consent: e.target.checked })} aria-invalid={!!errors.consent || undefined} aria-describedby={errors.consent ? "f-consent-err" : undefined} />
                <span>
                  {CONSENT}
                  {errors.consent && (
                    <span id="f-consent-err" role="alert" className="tickrow__err">
                      {errors.consent}
                    </span>
                  )}
                </span>
              </label>
            </div>

            <div className="sheet__submit">
              {formError && (
                <p role="alert" className="sheet__error arrive">
                  {formError}
                </p>
              )}
              <Button type="submit" size="lg" busy={busy} disabled={busy} className="w-full">
                Start the chat
                {!busy && (
                  <svg className="btn__arrow" width="18" height="18" viewBox="0 0 18 18" aria-hidden>
                    <path d="M3 9h11M9.5 4.5 14 9l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </Button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}

/** Icons for the three "Before you start" lines: the chat, the post, typing your own answers. */
const RULE_ICONS = [
  <svg key="chat" width="18" height="18" viewBox="0 0 18 18">
    <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3h0A1.5 1.5 0 0 1 3 10.5v-6Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>,
  <svg key="post" width="18" height="18" viewBox="0 0 18 18">
    <rect x="2.5" y="2.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="9" cy="9" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="12.6" cy="5.4" r=".7" fill="currentColor" />
  </svg>,
  <svg key="type" width="18" height="18" viewBox="0 0 18 18">
    <rect x="2" y="5" width="14" height="8.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5 8h.01M7.5 8h.01M10 8h.01M12.5 8h.01M6 10.75h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>,
];

function ValidMark() {
  return (
    <span className="fieldwrap__ok" aria-hidden>
      <svg width="12" height="12" viewBox="0 0 14 14">
        <path d="M3 7.4 5.8 10 11 4.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** A labelled field. `valid` adds a quiet check once the value passes; `bare` leaves the wrapper to the caller. */
function Field({ id, label, error, valid, bare, children }: { id: string; label: string; error?: string; valid?: boolean; bare?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="fld__label">
        <span>{label}</span>
        {error && (
          <span id={`${id}-err`} role="alert" className="fld__err">
            {error}
          </span>
        )}
      </label>
      {bare ? children : (
        <div className="fieldwrap">
          {children}
          {valid && <ValidMark />}
        </div>
      )}
    </div>
  );
}
