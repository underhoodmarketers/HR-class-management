"use client";

import { useState } from "react";
import { checkReferralName, verifyReferral } from "@/app/actions/checkout";

export type ConfirmedReferral = { name: string; last4: string; displayName: string };

/**
 * Optional "Referred by a friend?" for a Drop-In: the buyer types the
 * member's name, then confirms the last 4 digits of that member's phone.
 * Nothing about the member is shown until both match — then only their
 * first name and last initial. The referrer earns a free class once this
 * buyer attends their Drop-In class.
 */
export default function ReferralField({
  value,
  onChange,
}: {
  value: ConfirmedReferral | null;
  onChange: (referral: ConfirmedReferral | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [last4, setLast4] = useState("");
  const [step, setStep] = useState<"name" | "digits">("name");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setLast4("");
    setStep("name");
    setError(null);
    onChange(null);
  };

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <span>✓ Referred by {value.displayName}</span>
        <button type="button" onClick={reset} className="text-xs font-semibold hover:underline">
          Remove
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm font-semibold text-magenta hover:underline">
        Referred by a friend?
      </button>
    );
  }

  const checkName = async () => {
    setBusy(true);
    setError(null);
    const result = await checkReferralName(name);
    setBusy(false);
    if (result.ok) setStep("digits");
    else setError(result.error);
  };

  const confirmDigits = async () => {
    setBusy(true);
    setError(null);
    const result = await verifyReferral(name, last4);
    setBusy(false);
    if (result.ok) onChange({ name, last4, displayName: result.displayName });
    else setError(result.error);
  };

  return (
    <div className="space-y-2 rounded-xl border border-ink/10 p-3">
      <label className="label">Who referred you? (optional)</label>
      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (step === "digits") setStep("name");
            setError(null);
          }}
          placeholder="Your friend's name"
          autoComplete="off"
          className="input flex-1"
        />
        {step === "name" ? (
          <button
            type="button"
            onClick={checkName}
            disabled={busy || name.trim().length < 2}
            className="btn-subtle whitespace-nowrap px-4 disabled:opacity-40"
          >
            {busy ? "Checking…" : "Find"}
          </button>
        ) : null}
      </div>

      {step === "digits" ? (
        <div>
          <p className="mb-1.5 text-xs text-ink/60">
            Found them! To confirm it&apos;s the right person, enter the last 4 digits of their phone number.
          </p>
          <div className="flex gap-2">
            <input
              value={last4}
              onChange={(e) => {
                setLast4(e.target.value.replace(/\D/g, "").slice(0, 4));
                setError(null);
              }}
              inputMode="numeric"
              placeholder="Last 4 digits"
              autoComplete="off"
              className="input w-36"
            />
            <button
              type="button"
              onClick={confirmDigits}
              disabled={busy || last4.length !== 4}
              className="btn-subtle whitespace-nowrap px-4 disabled:opacity-40"
            >
              {busy ? "Checking…" : "Confirm"}
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
      <p className="text-xs text-ink/40">Your friend gets a free class after you attend yours.</p>
    </div>
  );
}
