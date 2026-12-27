"use client";

/**
 * What a class booking made by staff/instructors draws on, for the picked
 * customer — shared by the admin and instructor "add to class" forms.
 * Renders nothing (default "auto") when there's only one option; a hidden
 * "partner" value for a ClassPass/Gympass customer with no package; or a
 * choice when they could use more than one of: package credit, banked
 * makeup credit, partner visit.
 */
export type BookableCustomer = {
  id: number;
  name: string;
  hasCredits: boolean;
  hasRegularCredit: boolean;
  hasMakeupCredit: boolean;
  makeupCredits: number;
  /** "ClassPass" / "Gympass (Wellhub)" if they registered through a partner platform. */
  partnerLabel: string | null;
};

export const canBookCustomer = (c: BookableCustomer) => c.hasCredits || Boolean(c.partnerLabel);

/** Suffix shown after a customer's name in the picker. */
export function customerOptionNote(c: BookableCustomer, alreadyBooked = false): string {
  if (!canBookCustomer(c)) return " — no credits, can't book";
  if (alreadyBooked) return " — already booked";
  if (!c.hasCredits && c.partnerLabel) return ` — ${c.partnerLabel} visit`;
  if (c.hasMakeupCredit) return ` — ${c.makeupCredits} makeup credit${c.makeupCredits === 1 ? "" : "s"} banked`;
  return c.partnerLabel ? ` — also ${c.partnerLabel}` : "";
}

export default function CreditSourceChoice({ customer }: { customer: BookableCustomer | null }) {
  if (!customer) return null;
  if (!customer.hasCredits && customer.partnerLabel) {
    return <input type="hidden" name="creditSource" value="partner" />;
  }

  const options: { value: string; label: string }[] = [];
  if (customer.hasRegularCredit) options.push({ value: "regular", label: "Regular package credit" });
  if (customer.hasMakeupCredit) {
    options.push({
      value: "makeup",
      label: `Makeup credit (${customer.makeupCredits} banked)`,
    });
  }
  if (customer.partnerLabel) options.push({ value: "partner", label: `${customer.partnerLabel} visit (no credit used)` });
  if (options.length < 2) return null;

  return (
    <div className="rounded-xl border border-ink/10 p-3">
      <p className="mb-2 text-xs font-medium text-ink/60">How is {customer.name} paying for this class?</p>
      <div className="flex flex-col gap-1.5 text-sm">
        {options.map((o, i) => (
          <label key={o.value} className="flex items-center gap-2">
            <input type="radio" name="creditSource" value={o.value} defaultChecked={i === 0} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}
