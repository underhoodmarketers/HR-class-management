import { eq } from "drizzle-orm";
import { db } from "@/db";
import { locations, packages, users } from "@/db/schema";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { togglePromoCode, deletePromoCode, updatePromoCodeClassWindow } from "@/app/actions/admin";
import { formatMoney, formatDay, fromStudioTime } from "@/lib/utils";
import PromoCodeForm from "@/components/PromoCodeForm";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  invalid: "Fill in a code and a valid discount.",
  duplicate: "That code is already in use. Try a different one.",
  stripe_not_configured: "Payments aren't set up yet. Please contact support.",
  class_window: "Set both class dates (first on or before last), or clear both.",
};

function discountLabel(coupon: {
  percent_off: number | null;
  amount_off: number | null;
  duration: string;
  duration_in_months: number | null;
}) {
  const amount =
    coupon.percent_off != null
      ? `${coupon.percent_off}% off`
      : coupon.amount_off != null
      ? `${formatMoney(coupon.amount_off)} off`
      : "Discount";
  const duration =
    coupon.duration === "forever"
      ? "every renewal"
      : coupon.duration === "repeating"
      ? `${coupon.duration_in_months} month${coupon.duration_in_months === 1 ? "" : "s"}`
      : "first payment";
  return `${amount} · ${duration}`;
}

export default async function PromoCodesPage({
  searchParams,
}: {
  searchParams: { created?: string; saved?: string; error?: string };
}) {
  const banner =
    searchParams.error && errorMessages[searchParams.error]
      ? { tone: "error" as const, text: errorMessages[searchParams.error] }
      : searchParams.created
      ? { tone: "ok" as const, text: "Promo code created." }
      : searchParams.saved
      ? { tone: "ok" as const, text: "Saved." }
      : null;

  const [codes, allPackages, allLocations, allCustomers, ourPromoCodes] = await Promise.all([
    (await stripeConfigured())
      ? (await getStripe()).promotionCodes
          .list({ limit: 100, expand: ["data.coupon"] })
          .then((r) => r.data)
      : Promise.resolve([]),
    db.select().from(packages),
    db.select().from(locations),
    db.query.users.findMany({
      where: eq(users.role, "customer"),
      columns: { id: true, name: true, email: true },
      orderBy: (u, { asc }) => [asc(u.name)],
    }),
    db.query.promoCodes.findMany({
      with: {
        packages: { with: { package: true } },
        customers: { with: { user: true } },
        locations: { with: { location: true } },
      },
    }),
  ]);

  const ourDataByPromotionCodeId = new Map(
    ourPromoCodes.map((p) => [
      p.stripePromotionCodeId,
      {
        appId: p.id,
        maxUsesPerCustomer: p.maxUsesPerCustomer,
        classWindowStart: p.classWindowStart,
        classWindowEnd: p.classWindowEnd,
        packages: p.packages.map((x) => x.package.name),
        locations: p.locations.map((x) => x.location.name),
        customers: p.customers.map((x) => x.user.name),
      },
    ])
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl font-600">Promo codes</h1>
        <p className="text-sm text-ink/50">
          Discount codes customers can enter at checkout. Managed through Stripe.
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

      {!(await stripeConfigured()) ? (
        <div className="card p-6 text-sm text-ink/50">
          Payments aren&apos;t set up yet. Add Stripe keys to manage promo codes.
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[380px_1fr]">
          <div className="card h-fit p-6">
            <h2 className="mb-4 font-600">New promo code</h2>
            <PromoCodeForm
              packages={allPackages.map((p) => ({ id: p.id, name: p.name }))}
              locations={allLocations.map((l) => ({ id: l.id, name: l.name }))}
              customers={allCustomers}
            />
          </div>

          <div className="space-y-3">
            {codes.length === 0 ? (
              <div className="card p-6 text-sm text-ink/40">No promo codes yet.</div>
            ) : (
              codes.map((c) => {
                const coupon = typeof c.coupon === "object" ? c.coupon : null;
                const ours = ourDataByPromotionCodeId.get(c.id);
                const restrictionParts = [
                  ours?.packages.length ? `Packages: ${ours.packages.join(", ")}` : null,
                  ours?.locations.length ? `Studios: ${ours.locations.join(", ")}` : null,
                  ours?.customers.length ? `Customers: ${ours.customers.join(", ")}` : null,
                  ours?.maxUsesPerCustomer
                    ? `Max ${ours.maxUsesPerCustomer} use${ours.maxUsesPerCustomer === 1 ? "" : "s"} per customer`
                    : null,
                  ours?.classWindowStart && ours.classWindowEnd
                    ? `Classes ${formatDay(fromStudioTime(`${ours.classWindowStart}T12:00`))} – ${formatDay(
                        fromStudioTime(`${ours.classWindowEnd}T12:00`)
                      )}`
                    : null,
                ].filter(Boolean);
                return (
                  <div key={c.id} className="card flex items-center justify-between gap-3 p-5">
                    <div>
                      <p className="font-600">
                        {c.code}
                        {!c.active ? (
                          <span className="badge ml-2 bg-ink/10 text-ink/50">Inactive</span>
                        ) : null}
                      </p>
                      <p className="text-sm text-ink/50">
                        {coupon ? discountLabel(coupon) : "Discount"}
                      </p>
                      <p className="mt-1 text-xs text-ink/40">
                        {c.times_redeemed} used
                        {c.max_redemptions ? ` / ${c.max_redemptions} max` : ""}
                        {c.expires_at
                          ? ` · expires ${new Date(c.expires_at * 1000).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}`
                          : ""}
                      </p>
                      {restrictionParts.length > 0 ? (
                        <p className="mt-1 text-xs text-magenta-deep">{restrictionParts.join(" · ")}</p>
                      ) : null}
                      {ours ? (
                        <details className="mt-2 text-xs">
                          <summary className="cursor-pointer text-ink/50 hover:text-magenta-deep">
                            {ours.classWindowStart ? "Edit class dates" : "Limit to class dates"}
                          </summary>
                          <form action={updatePromoCodeClassWindow} className="mt-2 flex flex-wrap items-end gap-2">
                            <input type="hidden" name="id" value={ours.appId} />
                            <input
                              type="date"
                              name="classWindowStart"
                              defaultValue={ours.classWindowStart ?? ""}
                              className="input py-1 text-xs"
                              aria-label="Classes from"
                            />
                            <span className="pb-1.5 text-ink/40">to</span>
                            <input
                              type="date"
                              name="classWindowEnd"
                              defaultValue={ours.classWindowEnd ?? ""}
                              className="input py-1 text-xs"
                              aria-label="Classes until"
                            />
                            <button type="submit" className="btn-subtle px-3 py-1 text-xs">
                              Save
                            </button>
                          </form>
                          <p className="mt-1 text-ink/40">
                            Clear both dates to remove the limit. Applies to purchases from now on.
                          </p>
                        </details>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <form action={togglePromoCode}>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="active" value={String(c.active)} />
                        <button className="btn-ghost px-4 py-2 text-xs">
                          {c.active ? "Deactivate" : "Activate"}
                        </button>
                      </form>
                      {ours ? (
                        <ConfirmDeleteButton
                          id={ours.appId}
                          action={deletePromoCode}
                          confirmText={`Delete ${c.code}?\n\nThis deactivates it in Stripe (it can't be un-deleted) and removes its restrictions and usage history from this app.`}
                          className="rounded-full px-3 py-2 text-xs text-red-600 hover:bg-red-50"
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
