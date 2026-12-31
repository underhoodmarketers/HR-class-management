import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { packages, zellePayments } from "@/db/schema";
import { formatMoney, daysUntil, formatDay, stripeFeeCents } from "@/lib/utils";
import { requireUser } from "@/lib/guards";
import { getActiveMemberships } from "@/lib/queries";
import PackageTierCard from "@/components/PackageTierCard";
import BuyButton from "@/components/BuyButton";
import DropInBuyButton from "@/components/DropInBuyButton";
import ManualPaymentButton, { type ManualMethod } from "@/components/ManualPaymentButton";
import { getPaymentOptions, joinOr } from "@/lib/payments";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  unavailable: "That package is no longer available.",
  payment_reference_required: "Enter your payment confirmation number to submit for review.",
  payment_not_sent: "Please send the payment in your bank app first, then confirm you've sent it.",
  payment_amount_invalid: "Enter the amount you sent, e.g. 59.00.",
  method_unavailable: "That payment option isn't available any more — please pick another.",
  drop_in_class_required: "Pick the class you'd like to attend for your Drop-In.",
  drop_in_class_unavailable: "That class just filled up or is no longer available — please pick another.",
  referral_invalid: "We couldn't confirm that referral — check the name and last 4 digits, or leave it blank.",
};

export default async function PortalPackages({
  searchParams,
}: {
  searchParams: { package?: string; billing?: string; paymentRequested?: string; error?: string };
}) {
  const session = await requireUser();
  const highlightId = Number(searchParams.package) || null;
  const autoOpenBillingType =
    searchParams.billing === "recurring" || searchParams.billing === "one_time"
      ? searchParams.billing
      : null;

  const [pkgs, activeMemberships, payment, settings, myZellePayments] = await Promise.all([
    db.query.packages.findMany({
      where: eq(packages.active, true),
      with: { locations: { with: { location: true } } },
      orderBy: (p, { asc }) => [asc(p.priceCents)],
    }),
    getActiveMemberships(session.userId),
    getPaymentOptions(),
    getSettings(),
    db.query.zellePayments.findMany({
      where: eq(zellePayments.userId, session.userId),
      with: { package: true },
      orderBy: [desc(zellePayments.createdAt)],
      limit: 5,
    }),
  ]);
  const pendingZellePayments = myZellePayments.filter((z) => z.status === "pending");
  const methods: ManualMethod[] = payment.methods.map((m) => ({
    id: m.id,
    kind: m.kind,
    label: m.label,
    recipient: m.recipient,
    instructions: m.instructions,
    askForReference: m.askForReference,
    referenceLabel: m.referenceLabel,
  }));
  const canPay = payment.card || methods.length > 0;

  // Packages named "Tier — Duration" (e.g. "Starter — 3 Months") are grouped
  // into one card per tier with a duration switcher. Anything else (like the
  // Drop-In pack) is shown as its own standalone card.
  const tierGroups = new Map<string, typeof pkgs>();
  const standalone: typeof pkgs = [];
  for (const p of pkgs) {
    const [tier, duration] = p.name.split(" — ");
    if (duration) {
      if (!tierGroups.has(tier)) tierGroups.set(tier, []);
      tierGroups.get(tier)!.push(p);
    } else {
      standalone.push(p);
    }
  }
  for (const variants of tierGroups.values()) {
    variants.sort((a, b) => a.durationDays - b.durationDays);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-600">Packages</h1>
        <p className="text-sm text-ink/50">
          {payment.card
            ? methods.length > 0
              ? `Pick a plan and pay by card, ${joinOr(methods.map((m) => m.label))}.`
              : "Pick a plan and pay securely by card."
            : methods.length > 0
            ? `Pick a plan and pay with ${joinOr(methods.map((m) => m.label))}.`
            : "Pick a plan."}
        </p>
      </div>

      {!canPay ? (
        <div className="rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">
          To buy a package, contact {settings.name}
          {settings.contactEmail ? <> at <a className="font-600 underline" href={`mailto:${settings.contactEmail}`}>{settings.contactEmail}</a></> : null}
          {settings.contactPhone ? <> or {settings.contactPhone}</> : null}.
        </div>
      ) : null}

      {searchParams.error && errorMessages[searchParams.error] ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {errorMessages[searchParams.error]}
        </div>
      ) : null}

      {searchParams.paymentRequested ? (
        <div className="rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep">
          Thanks — we&apos;ll confirm your {searchParams.paymentRequested.slice(0, 60)} payment and activate your
          membership shortly.
        </div>
      ) : null}

      {pendingZellePayments.length > 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-amber-700">
            {pendingZellePayments.length === 1 ? "Payment" : "Payments"} awaiting confirmation
          </p>
          <ul className="space-y-1 text-sm text-amber-800">
            {pendingZellePayments.map((z) => (
              <li key={z.id}>
                {z.package.name} · {formatMoney(z.amountCents)} · {z.methodLabel ?? "Zelle"} · awaiting confirmation
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {activeMemberships.length > 0 ? (
        <div className="rounded-2xl border border-magenta/15 bg-blush/40 p-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink/50">
            You currently have
          </p>
          <ul className="space-y-2">
            {activeMemberships.map((m) => {
              const notStartedYet = m.startsAt > new Date();
              const days = daysUntil(m.endsAt);
              const verb = m.billingType === "recurring" ? "Renews" : "Expires";
              const when = notStartedYet
                ? `Starts ${formatDay(m.startsAt)}`
                : days <= 0
                ? `${verb} today`
                : days === 1
                ? `${verb} in 1 day`
                : `${verb} in ${days} days`;
              return (
                <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                  <span className="font-600 text-magenta-deep">{m.package.name}</span>
                  <span className="text-sm text-ink/60">
                    {m.creditsRemaining === null ? "Unlimited classes" : `${m.creditsRemaining} classes left`}
                    {" · "}
                    {when}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* Re-keyed after a payment request so any open payment popup closes. */}
      <div key={searchParams.paymentRequested ?? "packages"} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[...tierGroups.entries()].map(([tier, variants]) => (
          <PackageTierCard
            key={tier}
            tierName={tier}
            perWeekLabel={variants[0].description || ""}
            highlighted={variants.some((p) => p.id === highlightId)}
            initialVariantId={highlightId ?? undefined}
            autoOpenBillingType={autoOpenBillingType}
            card={payment.card}
            cardFee={payment.cardFee}
            methods={methods}
            variants={variants.map((p) => ({
              id: p.id,
              durationLabel: p.name.split(" — ")[1],
              credits: p.credits,
              priceCents: p.priceCents,
              recurringPriceCents: p.recurringPriceCents,
              billingWeeks: p.billingWeeks,
              locationNames: p.locations.map((pl) => pl.location.name),
            }))}
          />
        ))}

        {standalone.map((p) => (
          <div
            key={p.id}
            className={`card flex flex-col p-6 ${
              p.id === highlightId ? "ring-2 ring-magenta" : ""
            }`}
          >
            <p className="font-display text-xl font-600">{p.name}</p>
            <p className="mt-1 text-sm text-ink/50">{p.description}</p>
            <p className="mt-4 font-display text-3xl font-700 text-magenta">
              {formatMoney(p.priceCents)}
            </p>
            {payment.cardFee ? (
              <p className="text-xs text-ink/40">
                + {formatMoney(stripeFeeCents(p.priceCents))} card processing fee
              </p>
            ) : null}
            <ul className="mt-3 space-y-1 text-sm text-ink/60">
              <li>{p.credits ? `${p.credits} classes` : "Unlimited classes"}</li>
              <li>Valid for {p.durationDays} days</li>
              <li>
                {p.locations.length
                  ? p.locations.map((pl) => pl.location.name).join(", ")
                  : "All studios"}
              </li>
            </ul>
            <div className="mt-6 flex flex-col gap-2">
              {!payment.card ? null : p.isDropIn ? (
                <DropInBuyButton packageId={p.id} label="Buy now" className="btn-primary w-full" />
              ) : (
                <BuyButton
                  packageId={p.id}
                  billingType="one_time"
                  label="Buy now"
                  className="btn-primary w-full"
                  autoOpen={p.id === highlightId && autoOpenBillingType === "one_time"}
                />
              )}
              {methods.map((m, idx) => (
                <ManualPaymentButton
                  key={m.id}
                  packageId={p.id}
                  priceCents={p.priceCents}
                  method={m}
                  isDropIn={p.isDropIn}
                  className={!payment.card && idx === 0 ? "btn-primary w-full" : "btn-subtle w-full"}
                />
              ))}
              {payment.cardFee && methods.length > 0 ? (
                <p className="text-center text-xs text-ink/40">
                  No processing fee with {joinOr(methods.map((m) => m.label))}
                </p>
              ) : null}
            </div>
          </div>
        ))}

        {pkgs.length === 0 ? (
          <p className="text-sm text-ink/40">No packages available right now.</p>
        ) : null}
      </div>
    </div>
  );
}
