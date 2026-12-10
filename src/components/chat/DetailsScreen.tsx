"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, cx } from "@/components/ui";
import { BEFORE_YOU_START, CONSENT_TEXT, EXPERIENCE, JOIN_TEXT, LINKEDIN_ERROR, REQUIREMENTS, normalizeLinkedin } from "@/lib/validation";
import { saveChatId, savedChatId } from "./storage";

type Form = { fullName: string; email: string; phone: string; linkedin: string; experience: string; canJoinImmediately: boolean; consent: boolean };
const EMPTY: Form = { fullName: "", email: "", phone: "", linkedin: "", experience: "", canJoinImmediately: false, consent: false };

/** Same rules as the server (src/lib/validation.ts), checked here first so errors show at once. */
function check(f: Form): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.fullName.trim().length < 2) e.fullName = "Enter your name";
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = "Enter a valid email";
  if (!/^[6-9]\d{9}$/.test(f.phone)) e.phone = "Enter a 10-digit mobile number";
  if (!normalizeLinkedin(f.linkedin)) e.linkedin = LINKEDIN_ERROR;
  if (!f.experience) e.experience = "Choose one";
  if (!f.canJoinImmediately) e.canJoinImmediately = "Required for this role";
  if (!f.consent) e.consent = "Please agree to continue";
  return e;
}

export function DetailsScreen() {
  const router = useRouter();
  const [f, setF] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);

  // Offer to continue an unfinished chat started in this browser.
  useEffect(() => {
    const id = savedChatId();
    if (!id) return;
    fetch(`/api/interviews/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { ended?: boolean } | null) => {
        if (s && !s.ended) setResumeId(id);
      })
      .catch(() => {});
  }, []);

  const problems = check(f);
  const ok = {
    fullName: !problems.fullName,
    email: !problems.email,
    phone: !problems.phone,
    linkedin: !problems.linkedin,
  };

  const set = (patch: Partial<Form>) => {
    setF((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = check(f);
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`f-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const res = await fetch("/api/interviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
      const data = (await res.json()) as { id?: string; error?: string; fieldErrors?: Record<string, string> };
      if (!res.ok || !data.id) {
        if (data.fieldErrors) setErrors(data.fieldErrors);
        else setFormError(data.error ?? "Something went wrong. Please try again.");
        setBusy(false);
        return;
      }
      saveChatId(data.id);
      router.push(`/chat/${data.id}`);
    } catch {
      setFormError("We couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="loom" data-theme="loom">
      <header className="border-b-2 border-ink">
        <div className="mx-auto flex h-16 w-full max-w-[72rem] items-center justify-between gap-4 px-5 sm:px-10">
          <Wordmark />
        </div>
      </header>

      {resumeId && (
        <div className="band arrive">
          <div className="mx-auto flex w-full max-w-[72rem] flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-10">
            <span>You have a chat in progress.</span>
            <button type="button" className="btn btn--sm btn--on-band" onClick={() => router.push(`/chat/${resumeId}`)}>
              Continue it
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-[72rem] flex-1 px-5 pb-12 pt-8 sm:px-10 lg:pb-4 lg:pt-6">
        <form
          onSubmit={submit}
          noValidate
          className="grid gap-x-16 gap-y-8 lg:gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:[grid-template-areas:'intro_fields'_'rules_fields'_'rules_submit'] [grid-template-areas:'intro'_'fields'_'rules'_'submit']"
        >
          <div className="[grid-area:intro]">
            <h1 className="display text-[2.75rem] text-ink sm:text-[3.5rem] lg:text-[4.25rem]">Before we chat</h1>
            <p className="mt-4 max-w-[34ch] text-lg text-muted">A few details so we know who we’re talking to.</p>
            <ul className="tags" aria-label="Requirements for this role">
              {REQUIREMENTS.map((r) => (
                <li key={r} className="tag">
                  <CheckIcon />
                  {r}
                </li>
              ))}
            </ul>
          </div>

          <div className="[grid-area:rules] lg:self-start">
            <section aria-labelledby="start-h">
              <h2 id="start-h" className="label mb-2">Before you start</h2>
              <ol className="rows">
                {BEFORE_YOU_START.map((line, i) => (
                  <li key={line}>
                    <span className="rows__n">{i + 1}</span>
                    <span className="text-ink-2">{line}</span>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <div className="[grid-area:fields] ink-rule space-y-4 pt-5 lg:space-y-3 lg:pt-4">
            <Field id="f-fullName" label="Full name" error={errors.fullName} valid={ok.fullName}>
              <input id="f-fullName" className="field" autoComplete="name" value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} aria-invalid={!!errors.fullName || undefined} aria-describedby={errors.fullName ? "f-fullName-err" : undefined} />
            </Field>
            <Field id="f-email" label="Email" error={errors.email} valid={ok.email}>
              <input id="f-email" type="email" inputMode="email" className="field" autoComplete="email" value={f.email} onChange={(e) => set({ email: e.target.value })} aria-invalid={!!errors.email || undefined} aria-describedby={errors.email ? "f-email-err" : undefined} />
            </Field>
            <Field id="f-phone" label="Mobile" error={errors.phone} valid={ok.phone} bare>
              <div className="phone">
                <span className="inline-flex items-center border border-r-0 border-[color:var(--color-line-strong)] bg-paper-2 px-3 text-ink-2">+91</span>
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
                {ok.phone && <CheckIcon className="fieldwrap__ok" />}
                </span>
              </div>
            </Field>
            <Field id="f-linkedin" label="LinkedIn profile" error={errors.linkedin} valid={ok.linkedin}>
              <input id="f-linkedin" type="url" inputMode="url" className="field" autoComplete="url" placeholder="linkedin.com/in/your-name" value={f.linkedin} onChange={(e) => set({ linkedin: e.target.value })} aria-invalid={!!errors.linkedin || undefined} aria-describedby={errors.linkedin ? "f-linkedin-err" : undefined} />
            </Field>
            <div id="f-experience" tabIndex={-1} className="outline-none">
              <div className="mb-1.5 flex items-baseline gap-2 font-medium text-ink">
                <span id="f-experience-label">Years of experience</span>
                {errors.experience && (
                  <span id="f-experience-err" role="alert" className="arrive ml-auto text-sm font-normal text-error">
                    {errors.experience}
                  </span>
                )}
              </div>
              <div role="radiogroup" aria-labelledby="f-experience-label" aria-invalid={!!errors.experience || undefined} className="seg">
                {EXPERIENCE.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={f.experience === o} className="seg__opt" onClick={() => set({ experience: o })}>
                    {f.experience === o && <CheckIcon />}
                    {o}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1 lg:space-y-1.5">
              <Tick id="f-canJoinImmediately" checked={f.canJoinImmediately} onChange={(v) => set({ canJoinImmediately: v })} error={errors.canJoinImmediately}>
                {JOIN_TEXT}
              </Tick>
              <Tick id="f-consent" checked={f.consent} onChange={(v) => set({ consent: v })} error={errors.consent}>
                {CONSENT_TEXT}
              </Tick>
            </div>
          </div>

          <div className="[grid-area:submit] space-y-3">
            {formError && (
              <p role="alert" className="arrive border-l-2 border-error bg-paper-2 px-4 py-3 text-ink">
                {formError}
              </p>
            )}
            <Button type="submit" size="lg" busy={busy} disabled={busy} className="w-full">
              Start the chat
              {!busy && (
                <svg className="btn__arrow" width="18" height="18" viewBox="0 0 18 18" aria-hidden>
                  <path d="M3 9h11M9.5 4.5 14 9l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
                </svg>
              )}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}

/** Grade's wordmark for the candidate screens: an indigo square and the name. */
export function Wordmark({ suffix }: { suffix?: string }) {
  return (
    <span className="inline-flex items-center gap-3">
      <span aria-hidden className="grid h-7 w-7 place-items-center bg-accent text-[15px] font-semibold leading-none text-accent-ink">
        G
      </span>
      <span className="text-lg font-semibold leading-none text-ink">Grade</span>
      {suffix && <span className="hidden whitespace-nowrap border-l border-rule pl-3 text-muted sm:inline">{suffix}</span>}
    </span>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      <path d="M2.5 7.3 5.6 10.2 11.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
    </svg>
  );
}

/** A labelled field. `valid` adds a quiet tick once the value passes; `bare` leaves the wrapper to the caller. */
function Field({ id, label, error, valid, bare, children }: { id: string; label: string; error?: string; valid?: boolean; bare?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-baseline gap-2 font-medium text-ink">
        <span>{label}</span>
        {error && (
          <span id={`${id}-err`} role="alert" className="arrive ml-auto text-sm font-normal text-error">
            {error}
          </span>
        )}
      </label>
      {bare ? children : (
        <div className="fieldwrap">
          {children}
          {valid && <CheckIcon className="fieldwrap__ok" />}
        </div>
      )}
    </div>
  );
}

function Tick({ id, checked, onChange, error, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; error?: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="tickrow">
      <input id={id} type="checkbox" className="check" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-err` : undefined} />
      <span className="leading-snug">
        {children}
        {error && (
          <span id={`${id}-err`} role="alert" className={cx("arrive ml-2 text-sm text-error")}>
            {error}
          </span>
        )}
      </span>
    </label>
  );
}
