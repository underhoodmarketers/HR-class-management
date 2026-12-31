import { asc, desc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { locations, paymentMethods, zellePayments } from "@/db/schema";
import { approveZellePayment, rejectZellePayment } from "@/app/actions/admin";
import { saveCardSettings, togglePaymentMethod, deletePaymentMethod } from "@/app/actions/payments";
import PaymentMethodForm from "@/components/PaymentMethodForm";
import { METHOD_PRESETS } from "@/lib/payments";
import { getSettings } from "@/lib/settings";
import { stripeConfigured } from "@/lib/stripe";
import { formatDay, formatTime, formatMoney, formatAttendanceSlots, fromStudioTime } from "@/lib/utils";

function parseRequestedSlots(raw: string | null): { locationId: number; weekday: number }[] {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  method_label: "Give the payment method a name.",
};

const savedMessages: Record<string, string> = {
  card: "Card payment settings saved.",
  method: "Payment method saved.",
  deleted: "Payment method removed.",
};

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: { saved?: string; error?: string };
}) {
  const [settings, methods, pending, history, allLocations] = await Promise.all([
    getSettings(),
    db.query.paymentMethods.findMany({ orderBy: [asc(paymentMethods.sortOrder), asc(paymentMethods.id)] }),
    db.query.zellePayments.findMany({
      where: eq(zellePayments.status, "pending"),
      with: { user: true, package: true, session: { with: { location: true, classType: true } } },
      orderBy: [desc(zellePayments.createdAt)],
    }),
    db.query.zellePayments.findMany({
      where: ne(zellePayments.status, "pending"),
      with: { user: true, package: true, session: { with: { location: true, classType: true } } },
      orderBy: [desc(zellePayments.reviewedAt)],
      limit: 20,
    }),
    db.select().from(locations),
  ]);
  const locationNames = Object.fromEntries(allLocations.map((l) => [l.id, l.name]));

  const banner =
    searchParams.error && errorMessages[searchParams.error]
      ? { tone: "error" as const, text: errorMessages[searchParams.error] }
      : searchParams.saved
      ? { tone: "ok" as const, text: savedMessages[searchParams.saved] ?? "Saved." }
      : null;
  const stripeKeys = stripeConfigured();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl font-600">Payments</h1>
        <p className="text-sm text-ink/50">
          Choose how customers pay. For anything other than card, they tell you they&apos;ve paid;
          check it, then approve to grant their membership.
        </p>
      </div>

      {banner ? (
        <div
          className={
            banner.tone === "error"
              ? "rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
              : "rounded-2xl border border-magenta/20 bg-blush/40 p-4 text-sm text-magenta-deep"
          }
        >
          {banner.text}
        </div>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[380px_1fr]">
        <div className="space-y-6">
          <div className="card h-fit p-6">
            <h2 className="mb-1 font-600">Card payments</h2>
            <p className="mb-4 text-xs text-ink/50">Paid online through your own Stripe account.</p>
            {!stripeKeys ? (
              <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Stripe isn&apos;t connected on this copy of the app, so card payments are off whatever you choose here.
              </p>
            ) : null}
            <form action={saveCardSettings} className="space-y-3">
              <label className="flex items-center gap-2 text-sm text-ink/70">
                <input type="checkbox" name="cardPaymentsEnabled" defaultChecked={settings.cardPaymentsEnabled} />
                Accept card payments
              </label>
              <label className="flex items-center gap-2 text-sm text-ink/70">
                <input type="checkbox" name="cardFeeToCustomer" defaultChecked={settings.cardFeeToCustomer} />
                Add the card processing fee to the customer&apos;s total
              </label>
              <button className="btn-subtle w-full">Save card settings</button>
            </form>
          </div>

          <div className="card h-fit p-6">
            <h2 className="mb-1 font-600">Other ways to pay</h2>
            <p className="mb-4 text-xs text-ink/50">
              Zelle, Venmo, PayPal, bank transfer, cash or anything else. Each one gets its own button.
            </p>
            {methods.length === 0 ? (
              <p className="mb-4 text-sm text-ink/40">None yet.</p>
            ) : (
              <ul className="mb-5 space-y-2">
                {methods.map((m) => (
                  <li key={m.id} className="rounded-xl border border-ink/10 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-600">
                          {m.label}{" "}
                          {!m.active ? <span className="badge ml-1 bg-ink/10 text-ink/50">hidden</span> : null}
                        </p>
                        {m.recipient ? <p className="truncate text-xs text-ink/50">{m.recipient}</p> : null}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <form action={togglePaymentMethod}>
                          <input type="hidden" name="id" value={m.id} />
                          <button className="rounded-full px-2.5 py-1 text-xs font-semibold text-magenta hover:bg-blush">
                            {m.active ? "Hide" : "Show"}
                          </button>
                        </form>
                        <form action={deletePaymentMethod}>
                          <input type="hidden" name="id" value={m.id} />
                          <button className="rounded-full px-2.5 py-1 text-xs text-red-600 hover:bg-red-50">Remove</button>
                        </form>
                      </div>
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-semibold text-ink/50">Edit</summary>
                      <div className="mt-3">
                        <PaymentMethodForm presets={METHOD_PRESETS} method={m} />
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
            {/* Keyed on the count so the form starts empty again after each add. */}
            <details key={methods.length} open={methods.length === 0}>
              <summary className="cursor-pointer text-sm font-semibold text-magenta">+ Add a payment method</summary>
              <div className="mt-3">
                <PaymentMethodForm presets={METHOD_PRESETS} />
              </div>
            </details>
          </div>
        </div>

        <div className="space-y-6">
          <div>
            <h2 className="mb-3 font-600">
              Pending review {pending.length > 0 ? `(${pending.length})` : ""}
            </h2>
            {pending.length === 0 ? (
              <div className="card p-6 text-sm text-ink/40">Nothing to review.</div>
            ) : (
              <ul className="space-y-3">
                {pending.map((z) => {
                  const slots = parseRequestedSlots(z.requestedSlots);
                  const hasSchedule = slots.length > 0 || Boolean(z.requestedStartDate);
                  return (
                  <li key={z.id} className="card flex flex-wrap items-center justify-between gap-3 p-5">
                    <div>
                      <p className="font-600">{z.user.name}</p>
                      <p className="text-sm text-ink/60">
                        {z.package.name} · {formatMoney(z.amountCents)} ·{" "}
                        <span className="font-600">{z.methodLabel ?? "Zelle"}</span>
                      </p>
                      {hasSchedule ? (
                        <p className="mt-1 text-xs text-ink/50">
                          {slots.length > 0 ? formatAttendanceSlots(slots, locationNames) : "No day picked"}
                          {z.requestedStartDate
                            ? ` · starting ${formatDay(fromStudioTime(`${z.requestedStartDate}T00:00`))}`
                            : " · soonest available"}
                        </p>
                      ) : null}
                      {z.session ? (
                        <p className="mt-1 text-xs text-magenta-deep">
                          Spot held: {z.session.classType.name} · {z.session.location.name} ·{" "}
                          {formatDay(z.session.startsAt)} {formatTime(z.session.startsAt)}
                          {z.session.canceled ? " (class canceled)" : ""} — booked on approval
                        </p>
                      ) : null}
                      {z.amountSentCents !== null ? (
                        <p
                          className={`mt-1 text-xs font-600 ${
                            z.amountSentCents === z.amountCents ? "text-emerald-700" : "text-red-600"
                          }`}
                        >
                          Customer says they sent {formatMoney(z.amountSentCents)}
                          {z.amountSentCents === z.amountCents
                            ? " ✓"
                            : ` — package price is ${formatMoney(z.amountCents)}`}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-ink/40">
                        {z.confirmationNumber ? `Confirmation: ${z.confirmationNumber}` : "No reference given"}{" "}
                        · submitted {formatDay(z.createdAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <form action={rejectZellePayment}>
                        <input type="hidden" name="id" value={z.id} />
                        <button className="rounded-full px-3 py-1.5 text-xs text-red-600 hover:bg-red-50">
                          Reject
                        </button>
                      </form>
                      <form action={approveZellePayment} className="flex items-center gap-1.5">
                        <input type="hidden" name="id" value={z.id} />
                        <label className="flex items-center gap-1 text-xs text-ink/50" title="The amount you actually received — this is what Finances counts">
                          Received $
                          <input
                            name="amountReceived"
                            defaultValue={((z.amountSentCents ?? z.amountCents) / 100).toFixed(2)}
                            inputMode="decimal"
                            className="input w-20 px-2 py-1 text-xs"
                          />
                        </label>
                        <button className="btn-primary px-4 py-1.5 text-xs">Approve</button>
                      </form>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>

          {history.length > 0 ? (
            <div>
              <h2 className="mb-3 font-600">Recent history</h2>
              <ul className="card divide-y divide-ink/5">
                {history.map((z) => (
                  <li key={z.id} className="flex items-center justify-between gap-3 p-4 text-sm">
                    <div>
                      <span className="font-medium">{z.user.name}</span>
                      <span className="text-ink/50">
                        {" "}· {z.package.name} · {formatMoney(z.amountCents)} · {z.methodLabel ?? "Zelle"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={
                          z.status === "approved"
                            ? "badge bg-emerald-100 text-emerald-700"
                            : "badge bg-ink/10 text-ink/50"
                        }
                      >
                        {z.status}
                      </span>
                      {z.status === "rejected" ? (
                        <form action={approveZellePayment}>
                          <input type="hidden" name="id" value={z.id} />
                          <button className="rounded-full px-3 py-1 text-xs font-semibold text-magenta hover:bg-blush">
                            Approve anyway
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
