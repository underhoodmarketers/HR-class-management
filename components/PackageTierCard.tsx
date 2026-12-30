"use client";

import { useState } from "react";
import BuyButton from "@/components/BuyButton";
import ManualPaymentButton, { type ManualMethod } from "@/components/ManualPaymentButton";
import { type BillingType } from "@/app/actions/checkout";
import { formatMoney, stripeFeeCents } from "@/lib/utils";

type Variant = {
  id: number;
  durationLabel: string;
  credits: number | null;
  priceCents: number;
  recurringPriceCents: number | null;
  billingWeeks: number | null;
  locationNames: string[];
};

export default function PackageTierCard({
  tierName,
  perWeekLabel,
  variants,
  highlighted,
  initialVariantId,
  autoOpenBillingType,
  card,
  cardFee,
  methods,
}: {
  tierName: string;
  perWeekLabel: string;
  variants: Variant[];
  highlighted?: boolean;
  initialVariantId?: number;
  autoOpenBillingType?: BillingType | null;
  /** Card checkout available, and whether a processing fee is added. */
  card: boolean;
  cardFee: boolean;
  methods: ManualMethod[];
}) {
  const initialIndex = Math.max(
    0,
    variants.findIndex((v) => v.id === initialVariantId)
  );
  const [selected, setSelected] = useState(initialIndex);
  const v = variants[selected];
  const savingsCents =
    v.recurringPriceCents != null ? v.priceCents - v.recurringPriceCents : null;
  const isTarget = v.id === initialVariantId;

  return (
    <div className={`card flex flex-col p-6 ${highlighted ? "ring-2 ring-magenta" : ""}`}>
      <p className="font-display text-xl font-600">{tierName}</p>
      <p className="mt-1 text-sm text-ink/50">{perWeekLabel}</p>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {variants.map((variant, i) => (
          <button
            key={variant.id}
            type="button"
            onClick={() => setSelected(i)}
            className={
              i === selected
                ? "rounded-full bg-magenta px-3 py-1 text-xs font-medium text-white"
                : "rounded-full bg-ink/5 px-3 py-1 text-xs text-ink/60 hover:bg-ink/10"
            }
          >
            {variant.durationLabel}
          </button>
        ))}
      </div>

      <div className="mt-4">
        <p className="font-display text-3xl font-700 text-magenta">
          {formatMoney(v.priceCents)}
          <span className="ml-1 text-sm font-500 text-ink/40">paid in full</span>
        </p>
        {card && v.recurringPriceCents != null ? (
          <p className="mt-1 text-sm text-ink/60">
            or {formatMoney(v.recurringPriceCents)} every {v.billingWeeks} weeks on autopay
            {savingsCents ? (
              <span className="ml-1 text-magenta-deep">
                (save {formatMoney(savingsCents)})
              </span>
            ) : null}
          </p>
        ) : null}
        {cardFee ? (
          <p className="mt-1 text-xs text-ink/40">
            + {formatMoney(stripeFeeCents(v.priceCents))} card processing fee
          </p>
        ) : null}
      </div>

      <ul className="mt-3 space-y-1 text-sm text-ink/60">
        <li>{v.credits ? `${v.credits} classes` : "Unlimited classes"}</li>
        <li>{v.locationNames.length ? v.locationNames.join(", ") : "All studios"}</li>
      </ul>

      <div className="mt-6 flex flex-col gap-2">
        {card ? (
        <BuyButton
          packageId={v.id}
          billingType="one_time"
          label="Pay in full"
          className="btn-primary w-full"
          autoOpen={isTarget && autoOpenBillingType === "one_time"}
        />
        ) : null}
        {card && v.recurringPriceCents != null ? (
          <BuyButton
            packageId={v.id}
            billingType="recurring"
            label="Start autopay & save"
            className="btn-ghost w-full"
            autoOpen={isTarget && autoOpenBillingType === "recurring"}
          />
        ) : null}
        {methods.map((m, idx) => (
          <ManualPaymentButton
            key={m.id}
            packageId={v.id}
            priceCents={v.priceCents}
            method={m}
            className={!card && idx === 0 ? "btn-primary w-full" : "btn-subtle w-full"}
          />
        ))}
        {cardFee && methods.length > 0 ? (
          <p className="text-center text-xs text-ink/40">
            No processing fee with {methods.length > 1 ? `${methods.slice(0, -1).map((m) => m.label).join(", ")} or ${methods[methods.length - 1].label}` : methods[0]?.label}
          </p>
        ) : null}
      </div>
    </div>
  );
}
