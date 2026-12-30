"use client";

import { useState } from "react";
import { savePaymentMethod } from "@/app/actions/payments";
import { SubmitButton } from "./SubmitButton";

type Preset = { label: string; recipientHint: string; askForReference: boolean; referenceLabel: string | null };

const KIND_NAMES: Record<string, string> = {
  zelle: "Zelle",
  venmo: "Venmo",
  paypal: "PayPal",
  cashapp: "Cash App",
  bank_transfer: "Bank transfer",
  cash: "Cash at the studio",
  other: "Something else",
};

/** Add or edit one manual payment method. Picking a type pre-fills it. */
export default function PaymentMethodForm({
  presets,
  method,
}: {
  presets: Record<string, Preset>;
  method?: {
    id: number;
    kind: string;
    label: string;
    recipient: string | null;
    instructions: string | null;
    askForReference: boolean;
    referenceLabel: string | null;
  };
}) {
  const [kind, setKind] = useState(method?.kind ?? "zelle");
  const preset = presets[kind] ?? presets.other;
  const [label, setLabel] = useState(method?.label ?? preset.label);
  const [ask, setAsk] = useState(method?.askForReference ?? preset.askForReference);
  const [refLabel, setRefLabel] = useState(method?.referenceLabel ?? preset.referenceLabel ?? "");

  return (
    <form action={savePaymentMethod} className="space-y-3">
      {method ? <input type="hidden" name="id" value={method.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">Type</label>
          <select
            name="kind"
            value={kind}
            onChange={(e) => {
              const k = e.target.value;
              const p = presets[k] ?? presets.other;
              setKind(k);
              setLabel(p.label);
              setAsk(p.askForReference);
              setRefLabel(p.referenceLabel ?? "");
            }}
            className="input"
          >
            {Object.keys(presets).map((k) => (
              <option key={k} value={k}>
                {KIND_NAMES[k] ?? k}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Button says “Pay with …”</label>
          <input name="label" value={label} onChange={(e) => setLabel(e.target.value)} required maxLength={60} className="input" />
        </div>
      </div>
      <div>
        <label className="label">
          {kind === "cash" ? "Where to pay" : "Send payment to"} <span className="font-400 normal-case text-ink/40">(optional)</span>
        </label>
        <textarea
          name="recipient"
          defaultValue={method?.recipient ?? ""}
          placeholder={preset.recipientHint || undefined}
          rows={2}
          maxLength={200}
          className="input"
        />
      </div>
      <div>
        <label className="label">
          Instructions <span className="font-400 normal-case text-ink/40">(optional)</span>
        </label>
        <textarea
          name="instructions"
          defaultValue={method?.instructions ?? ""}
          placeholder="e.g. Put your name in the note."
          rows={2}
          maxLength={1000}
          className="input"
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-ink/70">
        <input type="checkbox" name="askForReference" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
        Ask the customer for a payment reference
      </label>
      {ask ? (
        <div>
          <label className="label">Reference is called</label>
          <input name="referenceLabel" value={refLabel} onChange={(e) => setRefLabel(e.target.value)} maxLength={80} placeholder="e.g. Transaction ID" className="input" />
        </div>
      ) : null}
      <SubmitButton className="w-full" pendingText="Saving…">
        {method ? "Save" : "Add payment method"}
      </SubmitButton>
    </form>
  );
}
