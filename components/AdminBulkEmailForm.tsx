"use client";

import { useMemo, useState } from "react";
import { shownEmail } from "@/lib/contact";
import { sendAdminBulkEmail } from "@/app/actions/admin";
import { SubmitButton } from "./SubmitButton";

type CustomerOption = { id: number; name: string; email: string };

const ONE_CUSTOMER = "one";
const optionLabel = (c: CustomerOption) => `${c.name} — ${shownEmail(c.email)}`;

export default function AdminBulkEmailForm({
  studios,
  totalCount,
  customers,
}: {
  studios: { id: number; name: string; customerCount: number }[];
  totalCount: number;
  customers: CustomerOption[];
}) {
  // "" = all customers, a studio id, or "one" for a single customer.
  const [audience, setAudience] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");

  const isOne = audience === ONE_CUSTOMER;
  // The typed text only counts once it exactly matches a listed customer,
  // so a half-typed name can never send to the wrong person.
  const picked = useMemo(
    () => (isOne ? customers.find((c) => optionLabel(c) === customerQuery.trim()) ?? null : null),
    [isOne, customers, customerQuery]
  );
  const count = isOne
    ? picked
      ? 1
      : 0
    : audience
    ? studios.find((s) => s.id === Number(audience))?.customerCount ?? 0
    : totalCount;
  const recipientText = isOne
    ? picked
      ? picked.name
      : "1 customer"
    : `${count} customer${count === 1 ? "" : "s"}`;

  return (
    <form
      action={sendAdminBulkEmail}
      onSubmit={(e) => {
        if (isOne && !picked) {
          e.preventDefault();
          return;
        }
        const who = isOne && picked ? `${picked.name} (${shownEmail(picked.email)})` : recipientText;
        if (!confirm(`Send this email to ${who}? This can't be undone.`)) {
          e.preventDefault();
        }
      }}
      className="space-y-3"
    >
      <input type="hidden" name="audience" value={isOne ? ONE_CUSTOMER : "group"} />
      <input type="hidden" name="locationId" value={isOne ? "" : audience} />
      <input type="hidden" name="customerId" value={picked?.id ?? ""} />

      <div>
        <label className="label">Send to</label>
        <select
          value={audience}
          onChange={(e) => {
            setAudience(e.target.value);
            setCustomerQuery("");
          }}
          className="input"
        >
          <option value="">All customers ({totalCount})</option>
          {studios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.customerCount})
            </option>
          ))}
          <option value={ONE_CUSTOMER}>One customer…</option>
        </select>
      </div>

      {isOne ? (
        <div>
          <label className="label">Customer</label>
          <input
            value={customerQuery}
            onChange={(e) => setCustomerQuery(e.target.value)}
            list="admin-email-customers"
            placeholder="Start typing a name or email…"
            autoComplete="off"
            autoFocus
            className="input"
          />
          <datalist id="admin-email-customers">
            {customers.map((c) => (
              <option key={c.id} value={optionLabel(c)} />
            ))}
          </datalist>
          {customerQuery.trim() && !picked ? (
            <p className="mt-1.5 text-xs text-ink/50">Pick a customer from the list.</p>
          ) : null}
        </div>
      ) : null}

      <div>
        <label className="label">Subject</label>
        <input name="subject" required className="input" />
      </div>
      <div>
        <label className="label">Message</label>
        <textarea name="body" rows={6} required className="input" />
      </div>
      <SubmitButton className="w-full disabled:cursor-not-allowed disabled:opacity-40" pendingText="Sending…" disabled={isOne && !picked}>
        Send to {recipientText}
      </SubmitButton>
    </form>
  );
}
