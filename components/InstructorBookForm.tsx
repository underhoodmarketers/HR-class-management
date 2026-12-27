"use client";

import { useState } from "react";
import { instructorBookClass } from "@/app/actions/instructor";
import { SubmitButton } from "./SubmitButton";
import CreditSourceChoice, { canBookCustomer, customerOptionNote, type BookableCustomer } from "./CreditSourceChoice";

type Customer = BookableCustomer;

export default function InstructorBookForm({
  sessionId,
  bookableCustomers,
  full,
}: {
  sessionId: number;
  bookableCustomers: Customer[];
  full: boolean;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);

  if (full) {
    return <p className="mt-3 border-t border-ink/5 pt-3 text-xs text-ink/40">Class is full.</p>;
  }
  if (bookableCustomers.length === 0) return null;

  const selected = bookableCustomers.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="mt-3 border-t border-ink/5 pt-3">
      <form action={instructorBookClass} className="space-y-2">
        <input type="hidden" name="sessionId" value={sessionId} />
        <div className="flex gap-2">
          <select
            name="userId"
            className="input"
            required
            defaultValue=""
            onChange={(e) => setSelectedId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="" disabled>
              Book a customer…
            </option>
            {bookableCustomers.map((c) => (
              <option key={c.id} value={c.id} disabled={!canBookCustomer(c)}>
                {c.name}
                {customerOptionNote(c)}
              </option>
            ))}
          </select>
          <SubmitButton className="px-4 text-sm">Book</SubmitButton>
        </div>

        <CreditSourceChoice customer={selected} />
      </form>
      <p className="mt-1.5 text-xs text-ink/40">
        Customers with no package or no remaining credits can&apos;t be booked, except
        ClassPass/Gympass members (checked in as a partner visit).
      </p>
    </div>
  );
}
