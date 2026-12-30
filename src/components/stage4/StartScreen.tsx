"use client";

import { useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { GradeMark } from "@/components/chat/GradeLogo";
import { TIME_LIMIT_MIN } from "@/lib/stage4/time-limit";
import goldG from "./g-gold.webp";
import "./stage4.css";

type Form = { name: string; phone: string; email: string; consent: boolean };
type Errors = Partial<Record<keyof Form, string>>;

const WHAT_NEXT = [
  { title: "A quick chat", text: "Talk with Grade\u2019s AI teammate about your ideas. Our team reads every chat." },
  { title: "A fun activity", text: "Partway through, turn your own idea into an Instagram post." },
  { title: `${TIME_LIMIT_MIN} minutes`, text: "The timer starts with the chat and can\u2019t be paused, so pick a quiet moment." },
];

/** Same rules as /api/s4/sessions, checked here first so errors show at once. */
function check(f: Form): Errors {
  const e: Errors = {};
  if (f.name.trim().length < 2) e.name = "Enter your full name";
  if (f.phone.length !== 10) e.phone = "Enter a 10-digit mobile number";
  else if (!/^[6-9]/.test(f.phone)) e.phone = "Mobile numbers start with 6, 7, 8 or 9";
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = "Enter a valid email";
  if (!f.consent) e.consent = "Please agree to continue";
  return e;
}

// Common slips in the mail services candidates here use most.
const DOMAIN_FIX: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmal.com": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmail.in": "gmail.com",
  "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com", "hotmial.com": "hotmail.com", "hotmail.con": "hotmail.com", "outlok.com": "outlook.com", "outlook.con": "outlook.com",
};
function betterEmail(email: string): string | undefined {
  const [user, domain] = email.trim().split("@");
  const fix = domain && Object.hasOwn(DOMAIN_FIX, domain.toLowerCase()) ? DOMAIN_FIX[domain.toLowerCase()] : undefined;
  return user && fix ? `${user}@${fix}` : undefined;
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="apply__err">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><circle cx="8" cy="8" r="6.5" /><path d="M8 4.8v3.8M8 11.1v.1" /></svg>
      {children}
    </p>
  );
}

function Field({ id, label, error, ok, children }: { id: string; label: string; error?: string; ok: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium">{label}</label>
      <div className="relative">
        {children}
        {ok && !error && (
          <svg className="apply__tick" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            <circle cx="10" cy="10" r="10" fill="#f8b92e" /><path d="m5.800 10.300 2.800 2.800 5.600-5.900" stroke="#1b1b1e" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {error && <FieldError id={`${id}-err`}>{error}</FieldError>}
    </div>
  );
}

export function StartScreen() {
  const router = useRouter();
  const [f, setF] = useState<Form>({ name: "", phone: "", email: "", consent: false });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [phoneActive, setPhoneActive] = useState(false);

  const set = (key: keyof Form, value: string | boolean) => {
    setF((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };
  const now = check(f);
  // Leaving a filled field checks it. An empty one waits for the button, so tabbing through is not punished.
  const leave = (key: "name" | "phone" | "email") => {
    if (f[key].trim()) setErrors((prev) => ({ ...prev, [key]: now[key] }));
  };
  // Keeps the field focused during the press, so an error cannot appear and move the target away mid-click.
  const keepStill = (e: MouseEvent) => e.preventDefault();
  const emailFix = betterEmail(f.email);
  const aria = (key: keyof Form) => ({ "aria-invalid": !!errors[key] || undefined, "aria-describedby": errors[key] ? `f-${key}-err` : undefined });

  // The headline greets them by name as they type it.
  const first = f.name.trim().split(/\s+/)[0].slice(0, 18);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const found = check(f);
    setErrors(found);
    const bad = Object.keys(found)[0];
    if (bad) return document.getElementById(`f-${bad}`)?.focus();
    setBusy(true);
    setFormError("");
    try {
      const res = await fetch("/api/s4/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), phone: f.phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? "Something went wrong. Please try again.");
      router.push(`/s4/${data.id}`);
    } catch (err) {
      setFormError(err instanceof TypeError ? "We couldn't reach the server. Check your connection and try again." : err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="portal welcome">
      <header className="welcome__bar">
        <p className="portal__brand"><GradeMark size={28} />Grade Capital</p>
        <p className="welcome__role">Social Presence Officer<span>Candidate assessment</span></p>
      </header>

      <div className="welcome__body">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="welcome__g" src={goldG.src} width={1400} height={1400} alt="" fetchPriority="high" />

      <div className="welcome__copy">
        <h1 className="portal__title">
          <span>Congratulations{first ? `, ${first[0].toUpperCase()}${first.slice(1)}` : ""}.</span>
          <span>You&rsquo;ve made it to this round.</span>
        </h1>
        <p className="welcome__lede">Next is a short assessment for the Social Presence Officer role, in the form of a quick chat.</p>
      </div>

        <form onSubmit={submit} noValidate className="apply">
          <h2 className="portal__title">Your details</h2>
          <p className="mt-2 text-md text-[var(--on-ink-2)]">Use the same details as in your application.</p>
          <div className="mt-6 grid gap-5">
            <Field id="f-name" label="Full name" error={errors.name} ok={!now.name}>
              <input id="f-name" className="apply__field" autoComplete="name" autoCapitalize="words" enterKeyHint="next" maxLength={80} placeholder="First and last name" value={f.name} onChange={(e) => set("name", e.target.value)} onBlur={() => leave("name")} {...aria("name")} />
            </Field>
            <Field id="f-phone" label="Mobile number" error={errors.phone} ok={!now.phone}>
              <span className="apply__code" aria-hidden>+91</span>
              <input id="f-phone" type="tel" inputMode="numeric" className="apply__field apply__field--phone" autoComplete="tel-national" enterKeyHint="next" placeholder="10-digit number"
                value={phoneActive ? f.phone : f.phone.replace(/^(\d{5})(\d+)$/, "$1 $2")}
                onFocus={() => setPhoneActive(true)}
                onBlur={() => { setPhoneActive(false); leave("phone"); }}
                onChange={(e) => {
                  const d = e.target.value.replace(/\D/g, "");
                  set("phone", (d.length > 10 ? d.replace(/^(91|0)/, "") : d).slice(0, 10)); // a pasted +91 or leading 0
                }} {...aria("phone")} />
            </Field>
            <div>
              <Field id="f-email" label="Email" error={errors.email} ok={!now.email && !emailFix}>
                <input id="f-email" type="email" inputMode="email" className="apply__field" autoComplete="email" enterKeyHint="go" maxLength={200} placeholder="you@example.com" value={f.email} onChange={(e) => set("email", e.target.value)} onBlur={() => leave("email")} {...aria("email")} />
              </Field>
              {emailFix && (
                <p className="mt-2 text-sm text-[var(--on-ink-2)]" role="status">
                  Did you mean <button type="button" className="apply__fix" onClick={() => set("email", emailFix)}>{emailFix}</button>?
                </p>
              )}
            </div>
            <div>
              <label htmlFor="f-consent" className="apply__consent" onMouseDown={keepStill}>
                <input id="f-consent" type="checkbox" className="apply__check" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} {...aria("consent")} />
                <span>I agree to Grade storing and reviewing this chat and my post for this hiring process.</span>
              </label>
              {errors.consent && <FieldError id="f-consent-err">{errors.consent}</FieldError>}
            </div>
          </div>
          {formError && <div className="mt-4"><FieldError id="f-form-err">{formError}</FieldError></div>}
          <button type="submit" disabled={busy} className="apply__go mt-5" onMouseDown={keepStill}>
            {busy && <span className="apply__spin" aria-hidden />}
            {busy ? "Opening your chat\u2026" : "Start the chat"}
          </button>
          <p className="mt-3.5 text-center text-sm text-[var(--on-ink-2)]">Your {TIME_LIMIT_MIN} minutes start on the next screen.</p>
        </form>

      <dl className="welcome__next">
        {WHAT_NEXT.map((x) => (
          <div key={x.title}>
            <dt>{x.title}</dt>
            <dd>{x.text}</dd>
          </div>
        ))}
      </dl>
      </div>
    </main>
  );
}
