"use client";

import { useState } from "react";
import { useFormState } from "react-dom";
import { runSetupAction, type SetupResult } from "@/app/actions/setup";
import { SubmitButton } from "./SubmitButton";

const MANUAL: { kind: string; label: string; hint: string }[] = [
  { kind: "zelle", label: "Zelle", hint: "Email or phone registered with Zelle" },
  { kind: "venmo", label: "Venmo", hint: "@your-venmo-handle" },
  { kind: "paypal", label: "PayPal", hint: "PayPal email or paypal.me link" },
  { kind: "cashapp", label: "Cash App", hint: "$cashtag" },
  { kind: "bank_transfer", label: "Bank transfer", hint: "Account name and number" },
  { kind: "cash", label: "Cash at the studio", hint: "e.g. Front desk, before class" },
];

export default function SetupForm({
  token,
  stripeReady,
  defaults,
  options,
}: {
  token: string;
  stripeReady: boolean;
  defaults: { timeZone: string; currency: string; locale: string };
  options: {
    timeZones: string[];
    currencies: { code: string; name: string }[];
    locales: { tag: string; example: string }[];
  };
}) {
  const [state, action] = useFormState(runSetupAction, null as SetupResult);
  const [brand, setBrand] = useState("#C2185B");
  const [accent, setAccent] = useState("#FF7B00");
  const [on, setOn] = useState<Record<string, boolean>>({});

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="token" value={token} />

      <Section n={1} title="Your school">
        <Field label="School name" name="schoolName" required placeholder="e.g. Sunrise Dance Academy" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact email" name="contactEmail" type="email" hint="Customers' replies go here" />
          <Field label="Contact phone" name="contactPhone" type="tel" />
        </div>
        <Field label="Website (optional)" name="websiteUrl" placeholder="https://yourschool.com" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Color label="Main colour" name="brandColor" value={brand} onChange={setBrand} />
          <Color label="Accent colour" name="accentColor" value={accent} onChange={setAccent} />
        </div>
        <span
          className="inline-flex rounded-full px-5 py-2.5 text-sm font-semibold text-white"
          style={{ background: `linear-gradient(120deg, ${accent} 0%, ${brand} 70%)` }}
        >
          Book a class
        </span>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="timezone">Time zone</label>
            <select id="timezone" name="timezone" defaultValue={defaults.timeZone} className="input">
              {options.timeZones.map((z) => (
                <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="currency">Currency</label>
            <select id="currency" name="currency" defaultValue={defaults.currency} className="input">
              {options.currencies.map((c) => (
                <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="locale">Date &amp; number format</label>
            <select id="locale" name="locale" defaultValue={defaults.locale} className="input">
              {options.locales.map((l) => (
                <option key={l.tag} value={l.tag}>{l.example}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-xs text-ink/40">You can upload your logo in Settings once you&apos;re in.</p>
      </Section>

      <Section n={2} title="Your admin login">
        <Field label="Your name" name="adminName" required autoComplete="name" />
        <Field label="Email" name="adminEmail" type="email" required autoComplete="email" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password" name="password" type="password" required minLength={10} autoComplete="new-password" hint="At least 10 characters" />
          <Field label="Password again" name="password2" type="password" required minLength={10} autoComplete="new-password" />
        </div>
      </Section>

      <Section n={3} title="Where you teach">
        <Field label="First studio or location" name="studioName" required placeholder="e.g. Downtown studio" />
        <Field label="Address (optional)" name="studioAddress" />
        <Field label="A class you teach (optional)" name="classTypeName" placeholder="e.g. Ballet, Hip Hop, Zumba" hint="You can add more class types later." />
      </Section>

      <Section n={4} title="How customers pay">
        <label className="flex items-start gap-2 text-sm text-ink/70">
          <input type="checkbox" name="cardPaymentsEnabled" defaultChecked={stripeReady} disabled={!stripeReady} className="mt-0.5" />
          <span>
            Card payments through Stripe
            {!stripeReady ? (
              <span className="block text-xs text-ink/40">Not connected on this app yet. Ask your provider to add your Stripe keys.</span>
            ) : null}
          </span>
        </label>
        <p className="text-xs text-ink/50">Other ways to pay (customers tell you they&apos;ve paid and you confirm):</p>
        <div className="space-y-2">
          {MANUAL.map((m) => (
            <div key={m.kind} className="rounded-xl border border-ink/10 p-3">
              <label className="flex items-center gap-2 text-sm text-ink/70">
                <input
                  type="checkbox"
                  name={`method_${m.kind}`}
                  checked={Boolean(on[m.kind])}
                  onChange={(e) => setOn({ ...on, [m.kind]: e.target.checked })}
                />
                {m.label}
              </label>
              {on[m.kind] ? (
                <input name={`recipient_${m.kind}`} placeholder={m.hint} maxLength={200} className="input mt-2" />
              ) : null}
            </div>
          ))}
        </div>
      </Section>

      <Section n={5} title="Waiver and the rest">
        <p className="text-sm text-ink/60">
          We&apos;ll add a starter liability waiver with your school&apos;s name. Review and edit it under Waiver before
          customers sign up. It isn&apos;t legal advice.
        </p>
      </Section>

      {state?.error ? (
        <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{state.error}</p>
      ) : null}
      <SubmitButton className="w-full" pendingText="Setting up…">Finish setup</SubmitButton>
    </form>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="card space-y-4 p-6">
      <h2 className="font-display text-xl font-600">
        <span className="mr-2 text-ink/30">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Field({ label, name, hint, ...rest }: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input id={name} name={name} className="input" {...rest} />
      {hint ? <p className="mt-1 text-xs text-ink/40">{hint}</p> : null}
    </div>
  );
}

function Color({ label, name, value, onChange }: { label: string; name: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <div className="flex items-center gap-3">
        <input id={name} name={name} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-ink/10 bg-white p-1" />
        <span className="font-mono text-sm uppercase text-ink/60">{value}</span>
      </div>
    </div>
  );
}
