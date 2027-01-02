import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, desc, isNull } from "drizzle-orm";
import { db } from "@/db";
import { locations, users, bookings, packages } from "@/db/schema";
import { formatDay, formatMoney, formatTime, formatAttendanceSlots } from "@/lib/utils";
import { getAmountPaidCents } from "@/lib/queries";
import { deleteCustomer } from "@/app/actions/admin";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";
import EditCustomerCard from "@/components/EditCustomerCard";
import MembershipCard from "@/components/MembershipCard";
import NotesCard from "@/components/NotesCard";
import TrialCreditCard from "@/components/TrialCreditCard";
import { CONTACT_ERROR_MESSAGES } from "@/lib/contact";
import { partnerLabel } from "@/lib/partners";
import { getReferralSummary } from "@/lib/referrals";

const REFERRAL_STATUS: Record<string, string> = {
  pending: "credit after their first class",
  rewarded: "free class credited",
  void: "no class attended",
};

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  ...CONTACT_ERROR_MESSAGES,
  invalid: "Fill in name, email, phone, date of birth, and at least one preferred studio.",
  exists: "Another account already uses that email.",
  membership_invalid: "Fill in a package, valid dates, and non-negative credits.",
  stripe_not_configured: "Payments aren't set up, so a promo code can't be created.",
  trial_window_expired: "Their trial class was more than a week ago — the conversion window has passed.",
  trial_free: "Their trial was free, so there is no amount to credit toward a package.",
  trial_code_failed: "Couldn't create the promo code in Stripe. Try again.",
};

export default async function CustomerDetail({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: {
    created?: string;
    updated?: string;
    error?: string;
    membership_updated?: string;
    membership_created?: string;
    membership_frozen?: string;
    membership_unfrozen?: string;
    notes_updated?: string;
    trial_code?: string;
    trial_code_amount?: string;
    from?: string;
  };
}) {
  const id = Number(params.id);
  if (isNaN(id)) notFound();

  const [customer, studios, allPackages] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, id),
      with: {
        memberships: {
          with: { package: true },
          orderBy: (m, { desc }) => [desc(m.createdAt)],
        },
        signatures: true,
        locations: true,
      },
    }),
    db
      .select()
      .from(locations)
      .where(and(eq(locations.active, true), isNull(locations.archivedAt))),
    db.select().from(packages),
  ]);
  if (!customer || customer.role !== "customer") notFound();
  // Family: a child on a parent's account, or a parent with children.
  const [familyParent, familyChildren] = await Promise.all([
    customer.parentUserId
      ? db.query.users.findFirst({ where: eq(users.id, customer.parentUserId), columns: { id: true, name: true, email: true } })
      : Promise.resolve(undefined),
    db.query.users.findMany({ where: eq(users.parentUserId, customer.id), columns: { id: true, name: true, dob: true } }),
  ]);

  const now = new Date();
  const referralSummary = await getReferralSummary(customer.id);
  const allBookings = await db.query.bookings.findMany({
    where: eq(bookings.userId, id),
    with: { session: { with: { classType: true, location: true } } },
    orderBy: [desc(bookings.createdAt)],
  });
  const myBookings = allBookings.slice(0, 20);

  const attended = (b: (typeof allBookings)[number]) =>
    b.status === "booked" && b.session.startsAt < now;

  // Classes used per membership — counted from actual bookings rather than
  // packageCredits - creditsRemaining, since leftover credits get swept into
  // the makeup pool on rollover (zeroing creditsRemaining without meaning
  // every credit was actually used).
  const usedCountByMembership = new Map<number, number>();
  for (const b of allBookings) {
    if (b.status !== "booked" || !b.membershipId) continue;
    usedCountByMembership.set(b.membershipId, (usedCountByMembership.get(b.membershipId) ?? 0) + 1);
  }

  // Prefer whichever membership is actually in use right now (matches the
  // booking flow's own resolution) — a newer purchase may just be queued to
  // start once that one ends, so it's not really "current" yet. If more than
  // one is queued (e.g. two packages bought back-to-back in the same
  // sitting), show whichever starts soonest, not whichever was purchased
  // last — the purchase order has no bearing on which one is "up next".
  // Only falls back to the most recent purchase for a fully lapsed customer
  // with nothing truly current or queued.
  const notStartedYet = customer.memberships
    .filter((m) => m.status === "active" && m.startsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const currentMembership =
    customer.memberships.find(
      (m) => m.status === "active" && m.startsAt <= now && m.endsAt > now
    ) ??
    notStartedYet[0] ??
    customer.memberships[0] ??
    null;
  // The class days the customer picked at checkout — from the current
  // package, else the latest one that has them. Shown when no admin note.
  const pickedSlots = (() => {
    for (const m of [currentMembership, ...customer.memberships]) {
      if (!m?.requestedSlots) continue;
      try {
        const slots = JSON.parse(m.requestedSlots) as { locationId: number; weekday: number }[];
        if (Array.isArray(slots) && slots.length > 0) return slots;
      } catch {
        /* ignore a malformed value */
      }
    }
    return [];
  })();
  const pickedDays =
    pickedSlots.length > 0
      ? formatAttendanceSlots(pickedSlots, Object.fromEntries(studios.map((s) => [s.id, s.name])))
      : null;
  const attendedInPackage = currentMembership
    ? allBookings.filter((b) => attended(b) && b.membershipId === currentMembership.id).length
    : 0;
  // Credits drawn from this package itself — makeup- and owed-credit
  // bookings are tied to the membership too but didn't spend its credits.
  const creditsUsedInPackage = currentMembership
    ? allBookings.filter(
        (b) =>
          b.status === "booked" &&
          b.membershipId === currentMembership.id &&
          !b.fromMakeupCredit &&
          !b.fromOwedCredit
      ).length
    : 0;
  const totalAttended = allBookings.filter(attended).length;

  // Most recent Drop-In (trial) membership, if any, and its class booking —
  // drives the "give a trial credit code" prompt below.
  const trialMembership = customer.memberships.find((m) => m.package.isDropIn) ?? null;
  const trialBooking = trialMembership
    ? allBookings.find((b) => b.membershipId === trialMembership.id && b.status === "booked")
    : null;
  const trialClassAt = trialBooking?.session.startsAt ?? null;
  const hoursSinceTrialClass = trialClassAt ? (now.getTime() - trialClassAt.getTime()) / (60 * 60 * 1000) : null;
  // Once a code has been issued, its exact value is locked in on the
  // membership row — use that instead of recomputing, so it can't drift
  // from what the actual Stripe coupon is worth if the package's price
  // changes later. Only compute live for the not-yet-issued preview.
  const trialAmountPaidCents = trialMembership
    ? trialMembership.trialCreditAmountCents ?? (await getAmountPaidCents(trialMembership))
    : 0;
  // A free trial (e.g. a 100%-off promo code) has nothing to credit.
  const trialCreditEligible =
    trialMembership !== null &&
    !trialMembership.trialCreditCode &&
    trialAmountPaidCents > 0 &&
    hoursSinceTrialClass !== null &&
    hoursSinceTrialClass >= 0 &&
    hoursSinceTrialClass <= 24 * 7;

  const banner =
    searchParams.error && errorMessages[searchParams.error]
      ? { tone: "error" as const, text: errorMessages[searchParams.error] }
      : searchParams.created
      ? { tone: "ok" as const, text: "Customer created." }
      : searchParams.updated
      ? { tone: "ok" as const, text: "Customer updated." }
      : searchParams.membership_updated
      ? { tone: "ok" as const, text: "Membership updated." }
      : searchParams.membership_created
      ? { tone: "ok" as const, text: "Membership added." }
      : searchParams.membership_frozen
      ? { tone: "ok" as const, text: "Membership frozen." }
      : searchParams.membership_unfrozen
      ? {
          tone: "ok" as const,
          text: `Membership resumed — end date extended by ${searchParams.membership_unfrozen} day${
            searchParams.membership_unfrozen === "1" ? "" : "s"
          }.`,
        }
      : searchParams.notes_updated
      ? { tone: "ok" as const, text: "Notes updated." }
      : searchParams.trial_code
      ? {
          tone: "ok" as const,
          text: `Trial credit code created: ${searchParams.trial_code}${
            searchParams.trial_code_amount
              ? ` — worth ${formatMoney(Number(searchParams.trial_code_amount))}`
              : ""
          }`,
        }
      : null;

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Link
            href={searchParams.from ? `/admin/customers?${searchParams.from}` : "/admin/customers"}
            className="text-sm text-magenta"
          >
            ← All customers
          </Link>
          <h1 className="mt-2 font-display text-3xl font-600">{customer.name}</h1>
          <p className="text-sm text-ink/50">
            Joined {formatDay(customer.createdAt)}
            {partnerLabel(customer.partnerPlatform) ? (
              <span className="badge ml-2 bg-sky-100 text-sky-700">
                {partnerLabel(customer.partnerPlatform)} member
              </span>
            ) : null}
          </p>
          {familyParent || familyChildren.length > 0 ? (
            <p className="mt-1 text-sm text-ink/50">
              {familyParent ? (
                <>
                  Child on{" "}
                  <Link href={`/admin/customers/${familyParent.id}`} className="text-magenta-deep hover:underline">
                    {familyParent.name}
                  </Link>
                  &apos;s account. They book, pay and get the emails.
                </>
              ) : (
                <>
                  Family:{" "}
                  {familyChildren.map((k, i) => (
                    <span key={k.id}>
                      {i > 0 ? ", " : null}
                      <Link href={`/admin/customers/${k.id}`} className="text-magenta-deep hover:underline">
                        {k.name}
                      </Link>
                    </span>
                  ))}
                </>
              )}
            </p>
          ) : null}
          {referralSummary.referredBy || referralSummary.referred.length > 0 ? (
            <p className="mt-1 text-sm text-ink/50">
              {referralSummary.referredBy ? (
                <>
                  Referred by{" "}
                  <Link href={`/admin/customers/${referralSummary.referredBy.referrer.id}`} className="text-magenta-deep hover:underline">
                    {referralSummary.referredBy.referrer.name}
                  </Link>{" "}
                  ({REFERRAL_STATUS[referralSummary.referredBy.status] ?? referralSummary.referredBy.status})
                </>
              ) : null}
              {referralSummary.referredBy && referralSummary.referred.length > 0 ? " · " : null}
              {referralSummary.referred.length > 0 ? (
                <>
                  Referred {referralSummary.referred.length}:{" "}
                  {referralSummary.referred.map((r, i) => (
                    <span key={r.id}>
                      {i > 0 ? ", " : null}
                      <Link href={`/admin/customers/${r.referred.id}`} className="text-magenta-deep hover:underline">
                        {r.referred.name}
                      </Link>{" "}
                      ({REFERRAL_STATUS[r.status] ?? r.status})
                    </span>
                  ))}
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <ConfirmDeleteButton
          id={customer.id}
          action={deleteCustomer}
          confirmText={`Delete ${customer.name}?\n\nThis removes their account, memberships, bookings, and waiver record. This can't be undone.`}
          className="rounded-full border border-red-200 px-4 py-2 text-sm text-red-600 hover:bg-red-50"
        />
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

      <div className="grid gap-6 lg:grid-cols-3">
        <EditCustomerCard
          customer={{
            id: customer.id,
            name: customer.name,
            email: customer.email,
            phone: customer.phone,
            dob: customer.dob,
            instagram: customer.instagram,
            preferredDays: customer.preferredDays,
            locationIds: customer.locations.map((l) => l.locationId),
          }}
          studios={studios}
          pickedDays={pickedDays}
          parentEmail={familyParent?.email ?? null}
        />

        <div className="card p-6">
          <h2 className="mb-3 text-sm font-700 uppercase tracking-wide text-ink/50">Waiver</h2>
          {customer.signatures.length ? (
            <ul className="space-y-1.5">
              {customer.signatures.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {s.kind === "minor"
                      ? `Minor waiver · signed by ${s.guardianRelationship ? `${s.guardianRelationship.toLowerCase()} ` : "guardian "}“${s.signedName}”`
                      : `Signed “${s.signedName}”`}{" "}
                    · v{s.version} · {formatDay(s.signedAt)}
                  </span>
                  <a
                    href={`/admin/customers/${customer.id}/waiver/${s.id}`}
                    className="text-xs font-semibold text-magenta hover:underline"
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-amber-600">Not signed yet.</p>
          )}
        </div>

        <MembershipCard
          customerId={customer.id}
          membership={
            currentMembership
              ? {
                  id: currentMembership.id,
                  packageId: currentMembership.packageId,
                  packageName: currentMembership.package.name,
                  packageCredits: currentMembership.package.credits,
                  status: currentMembership.status,
                  creditsRemaining: currentMembership.creditsRemaining,
                  startsAt: currentMembership.startsAt,
                  endsAt: currentMembership.endsAt,
                  frozenAt: currentMembership.frozenAt,
                  billingType: currentMembership.billingType,
                }
              : null
          }
          packages={allPackages.map((p) => ({
            id: p.id,
            name: p.name,
            priceCents: p.priceCents,
            credits: p.credits,
            durationDays: p.durationDays,
          }))}
          attendedInPackage={attendedInPackage}
          creditsUsedInPackage={creditsUsedInPackage}
          totalAttended={totalAttended}
          creditsOwed={customer.creditsOwed}
          makeupCredits={customer.makeupCredits}
        />
      </div>

      <NotesCard customerId={customer.id} notes={customer.notes} />

      {trialMembership && (trialMembership.trialCreditCode || trialCreditEligible) ? (
        <TrialCreditCard
          customerId={customer.id}
          membershipId={trialMembership.id}
          code={trialMembership.trialCreditCode}
          amountPaidCents={trialAmountPaidCents}
          trialClassAt={trialClassAt}
        />
      ) : null}

      {customer.memberships.length > 1 ? (
        <div className="card p-6">
          <h2 className="mb-3 text-sm font-700 uppercase tracking-wide text-ink/50">
            Membership history
          </h2>
          <ul className="divide-y divide-ink/5 text-sm">
            {customer.memberships
              .filter((m) => m.id !== currentMembership?.id)
              .map((m) => {
              const used = usedCountByMembership.get(m.id) ?? 0;
              const total = m.package.credits;
              const notStartedYet = m.status === "active" && m.startsAt > now;
              return (
                <li key={m.id} className="flex items-center justify-between py-2">
                  <span>
                    {m.package.name}{" "}
                    <span className="text-ink/40">({formatMoney(m.amountPaidCents ?? m.package.priceCents)})</span>{" "}
                    <span className="text-ink/40">
                      {total === null ? `${used} used` : `(${used}/${total})`}
                    </span>
                  </span>
                  <span className="text-right text-ink/50">
                    {formatDay(m.startsAt)} – {formatDay(m.endsAt)}
                    <span className="badge ml-2 bg-blush text-magenta-deep">
                      {notStartedYet ? "queued" : m.status}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="card p-6">
        <h2 className="mb-4 font-600">Booking history</h2>
        {myBookings.length ? (
          <ul className="divide-y divide-ink/5 text-sm">
            {myBookings.map((b) => (
              <li key={b.id} className="flex items-center justify-between py-2.5">
                <span>{b.session.classType.name} · {b.session.location.name}</span>
                <span className="text-ink/50">
                  {formatDay(b.session.startsAt)} {formatTime(b.session.startsAt)}
                  {partnerLabel(b.partnerPlatform) ? ` · ${partnerLabel(b.partnerPlatform)} visit` : ""}
                  {b.status === "canceled" ? " · canceled" : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink/40">No bookings yet.</p>
        )}
      </div>
    </div>
  );
}
