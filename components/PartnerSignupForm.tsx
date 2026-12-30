"use client";

import { useFormState } from "react-dom";
import { registerPartnerAction, type PartnerRegistrationResult } from "@/app/actions/partner";
import { SubmitButton } from "./SubmitButton";
import { PHONE_INPUT_PATTERN, PHONE_INPUT_TITLE } from "@/lib/contact";
import { PARTNER_PLATFORMS } from "@/lib/partners";

export function PartnerSignupForm({
  waiverTitle,
  waiverBody,
  studios,
  platforms,
}: {
  /** Partner platforms the school has switched on. */
  platforms: string[];
  waiverTitle: string;
  waiverBody: string;
  studios: { id: number; name: string }[];
}) {
  const [state, action] = useFormState(registerPartnerAction, null as PartnerRegistrationResult);

  if (state?.ok) {
    return (
      <div className="space-y-3 text-center">
        <p className="text-3xl">🎉</p>
        <p className="font-700">You&apos;re all set, {state.name.split(" ")[0]}!</p>
        <p className="text-sm text-ink/60">
          {state.alreadyRegistered
            ? `We already had your profile — it's now marked as ${state.platformLabel}, and your waiver is on file.`
            : `Your profile and signed waiver are on file as a ${state.platformLabel} member.`}{" "}
          Keep booking your classes through the {state.platformLabel} app and just check in with your
          instructor when you arrive. You don&apos;t need to do this again.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      {/* Honeypot — invisible to real users; a bot filling every input trips it. */}
      <div className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden" aria-hidden="true">
        <label htmlFor="website">Leave this field blank</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div>
        <label className="label">I book through</label>
        <div className="grid grid-cols-2 gap-2">
          {(Object.entries(PARTNER_PLATFORMS) as [string, string][])
            .filter(([value]) => platforms.includes(value))
            .map(([value, label]) => (
            <label
              key={value}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-ink/10 px-3 py-2.5 text-sm font-600 text-ink/70 has-[:checked]:border-magenta has-[:checked]:bg-blush has-[:checked]:text-magenta-deep"
            >
              <input type="radio" name="platform" value={value} required defaultChecked={platforms.length === 1} className="accent-magenta" />
              {label}
            </label>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="name">Full name</label>
          <input id="name" name="name" required autoComplete="name" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="phone">Phone</label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            pattern={PHONE_INPUT_PATTERN}
            title={PHONE_INPUT_TITLE}
            placeholder="(469) 555-0123"
            required
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor="dob">Date of birth</label>
          <input id="dob" name="dob" type="date" required className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label">Studio you&apos;ll attend</label>
          <div className="flex flex-wrap gap-3 rounded-xl border border-ink/10 p-3">
            {studios.map((s) => (
              <label key={s.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" name="locationIds" value={s.id} />
                {s.name}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-magenta/15 bg-blush/40 p-4">
        <p className="mb-1 text-sm font-700 text-magenta-deep">{waiverTitle}</p>
        <div className="max-h-40 overflow-y-auto whitespace-pre-line pr-2 text-xs leading-relaxed text-ink/70">
          {waiverBody}
        </div>
        <div className="mt-3">
          <label className="label" htmlFor="signedName">Type your name to sign</label>
          <input id="signedName" name="signedName" placeholder="Your legal name" className="input" required />
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm text-ink/70">
          <input type="checkbox" name="agree" className="mt-0.5 h-4 w-4 accent-magenta" required />
          I have read and agree to the liability waiver above.
        </label>
      </div>

      {state && !state.ok ? (
        <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{state.error}</p>
      ) : null}

      <SubmitButton className="w-full" pendingText="Registering…">
        Register &amp; sign waiver
      </SubmitButton>
    </form>
  );
}
