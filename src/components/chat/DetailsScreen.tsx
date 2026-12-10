"use client";

import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { BEFORE_YOU_START, CONSENT_TEXT, EXPERIENCE, JOIN_TEXT, LINKEDIN_ERROR, REQUIREMENTS, normalizeLinkedin } from "@/lib/validation";
import { saveChatId, savedChatId } from "./storage";
import { GradeTile } from "./GradeLogo";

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

  const expIndex = EXPERIENCE.findIndex((o) => o === f.experience);

  return (
    <div className="calm" data-theme="calm">
      <header className="details-top">
        <div className="details-top__in">
          <Wordmark />
        </div>
      </header>

      {resumeId && (
        <div className="resume arrive">
          <span>You have a chat in progress.</span>
          <button type="button" className="btn btn--sm btn--secondary" onClick={() => router.push(`/chat/${resumeId}`)}>
            Continue it
          </button>
        </div>
      )}

      <main className="flex-1">
        <form onSubmit={submit} noValidate className="details">
          <div className="details__intro">
            <h1 className="display details__title">Before we chat, a little about you.</h1>
            <p className="details__lede">Just the basics, so our team knows who they’re reading.</p>
            <ul className="reqs" aria-label="Requirements for this role">
              {REQUIREMENTS.map((r) => (
                <li key={r} className="req">
                  <CheckIcon />
                  {r}
                </li>
              ))}
            </ul>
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
            <Field id="f-fullName" label="Full name" error={errors.fullName} valid={ok.fullName}>
              <input id="f-fullName" className="field" autoComplete="name" value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} aria-invalid={!!errors.fullName || undefined} aria-describedby={errors.fullName ? "f-fullName-err" : undefined} />
            </Field>
            <Field id="f-email" label="Email" error={errors.email} valid={ok.email}>
              <input id="f-email" type="email" inputMode="email" className="field" autoComplete="email" value={f.email} onChange={(e) => set({ email: e.target.value })} aria-invalid={!!errors.email || undefined} aria-describedby={errors.email ? "f-email-err" : undefined} />
            </Field>
            <Field id="f-phone" label="Mobile" error={errors.phone} valid={ok.phone} bare>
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
                {ok.phone && <ValidMark />}
                </span>
              </div>
            </Field>
            <Field id="f-linkedin" label="LinkedIn profile" error={errors.linkedin} valid={ok.linkedin}>
              <input id="f-linkedin" type="url" inputMode="url" className="field" autoComplete="url" placeholder="linkedin.com/in/your-name" value={f.linkedin} onChange={(e) => set({ linkedin: e.target.value })} aria-invalid={!!errors.linkedin || undefined} aria-describedby={errors.linkedin ? "f-linkedin-err" : undefined} />
            </Field>
            <div id="f-experience" tabIndex={-1} className="outline-none">
              <div className="fld__label">
                <span id="f-experience-label">Years of experience</span>
                {errors.experience && (
                  <span id="f-experience-err" role="alert" className="fld__err">
                    {errors.experience}
                  </span>
                )}
              </div>
              <div
                role="radiogroup"
                aria-labelledby="f-experience-label"
                aria-invalid={!!errors.experience || undefined}
                className="seg"
                style={{ "--n": EXPERIENCE.length, "--i": Math.max(expIndex, 0) } as CSSProperties}
              >
                {EXPERIENCE.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={f.experience === o} className="seg__opt" onClick={() => set({ experience: o })}>
                    {o} yrs
                  </button>
                ))}
                <span className="seg__thumb" aria-hidden data-empty={expIndex < 0 || undefined} />
              </div>
            </div>

            <div className="ticks">
              <Tick id="f-canJoinImmediately" checked={f.canJoinImmediately} onChange={(v) => set({ canJoinImmediately: v })} error={errors.canJoinImmediately}>
                {JOIN_TEXT}
              </Tick>
              <Tick id="f-consent" checked={f.consent} onChange={(v) => set({ consent: v })} error={errors.consent}>
                {CONSENT_TEXT}
              </Tick>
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

/** Icons for the three "Before you start" lines: the chat, staying on the page, typing your own answers. */
const RULE_ICONS = [
  <svg key="chat" width="18" height="18" viewBox="0 0 18 18">
    <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3h0A1.5 1.5 0 0 1 3 10.5v-6Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>,
  <svg key="page" width="18" height="18" viewBox="0 0 18 18">
    <rect x="2.5" y="3.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M2.5 6.5h13" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="4.75" cy="5" r=".6" fill="currentColor" />
  </svg>,
  <svg key="type" width="18" height="18" viewBox="0 0 18 18">
    <rect x="2" y="5" width="14" height="8.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5 8h.01M7.5 8h.01M10 8h.01M12.5 8h.01M6 10.75h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>,
];

/** Grade Capital's logo for the candidate screens: the gold G on its dark tile, and the wordmark. */
export function Wordmark({ suffix }: { suffix?: string }) {
  return (
    <span className="wordmark" role="img" aria-label="Grade Capital">
      <GradeTile size={34} />
      <span className="wordmark__type" aria-hidden>
        <span className="wordmark__name">GRADE</span>
        <span className="wordmark__sub">CAPITAL</span>
      </span>
      {suffix && <span className="wordmark__suffix hidden sm:inline">{suffix}</span>}
    </span>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      <path d="M3 7.4 5.8 10 11 4.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The small pine check that settles into a field once its value passes. */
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

function Tick({ id, checked, onChange, error, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; error?: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="tickrow">
      <input id={id} type="checkbox" className="check" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-err` : undefined} />
      <span>
        {children}
        {error && (
          <span id={`${id}-err`} role="alert" className="tickrow__err">
            {error}
          </span>
        )}
      </span>
    </label>
  );
}
