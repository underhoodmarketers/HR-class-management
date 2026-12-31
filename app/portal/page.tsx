import Link from "next/link";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { bookings, users } from "@/db/schema";
import { requireUser } from "@/lib/guards";
import { getActiveMembership } from "@/lib/queries";
import { getCurrentMonthLeaderboard, getLastMonthChampion } from "@/lib/leaderboard";
import { formatDay, formatTime, isBirthdayToday } from "@/lib/utils";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import Leaderboard from "@/components/Leaderboard";
import CancelSubscriptionButton from "@/components/CancelSubscriptionButton";

export const dynamic = "force-dynamic";

const cancelErrorMessages: Record<string, string> = {
  cancel_invalid: "That subscription can't be canceled from here.",
};

export default async function PortalHome({
  searchParams,
}: {
  searchParams: { purchase?: string; canceled?: string; error?: string };
}) {
  const session = await requireUser();

  const [active, profile, current, lastMonth] = await Promise.all([
    getActiveMembership(session.userId),
    db.query.users.findFirst({ where: eq(users.id, session.userId) }),
    getCurrentMonthLeaderboard(),
    getLastMonthChampion(),
  ]);
  // Only worth checking for a queued future package when there's no
  // currently-usable one — that's the only case where it'd change what's shown.
  const future = active ? null : await getActiveMembership(session.userId, { requireStarted: false });
  const now = new Date();

  // Live from Stripe, not stored locally — always accurate, no sync to drift.
  let subscriptionCancelAt: Date | null = null;
  if (
    active &&
    active.membership.billingType === "recurring" &&
    active.membership.stripeSubscriptionId &&
    (await stripeConfigured())
  ) {
    const subscription = await (await getStripe()).subscriptions.retrieve(active.membership.stripeSubscriptionId);
    if (subscription.cancel_at) {
      subscriptionCancelAt = new Date(subscription.cancel_at * 1000);
    } else if (subscription.cancel_at_period_end) {
      subscriptionCancelAt = new Date(subscription.current_period_end * 1000);
    }
  }

  const myBookings = await db.query.bookings.findMany({
    where: and(eq(bookings.userId, session.userId), eq(bookings.status, "booked")),
    with: { session: { with: { classType: true, location: true } } },
  });

  // The soonest booking that hasn't happened yet — not just whichever was
  // booked first, since an earlier-created booking may already be in the past.
  const upcoming =
    myBookings
      .filter((b) => b.session.startsAt > now && !b.session.canceled)
      .sort((a, b) => a.session.startsAt.getTime() - b.session.startsAt.getTime())[0] ?? null;

  const isBirthday = profile?.dob ? isBirthdayToday(profile.dob) : false;

  return (
    <div className="space-y-6">
      {isBirthday ? (
        <div className="rounded-2xl border border-magenta/20 bg-gradient-to-r from-blush to-cream p-5 text-center">
          <p className="font-display text-xl font-600 text-magenta-deep">
            🎉 Happy Birthday, {session.name.split(" ")[0]}! 🎉
          </p>
          <p className="mt-1 text-sm text-ink/60">Wishing you a wonderful day from all of us.</p>
        </div>
      ) : null}

      {searchParams.purchase === "success" ? (
        <div className="rounded-2xl bg-emerald-50 px-5 py-4 text-sm text-emerald-800">
          Payment received — your membership is active. Time to book a class!
        </div>
      ) : null}

      {searchParams.canceled === "1" ? (
        <div className="rounded-2xl bg-emerald-50 px-5 py-4 text-sm text-emerald-800">
          Autopay canceled — you won&apos;t be charged again after your notice period ends.
        </div>
      ) : searchParams.canceled === "already" ? (
        <div className="rounded-2xl bg-amber-50 px-5 py-4 text-sm text-amber-800">
          That subscription is already set to cancel.
        </div>
      ) : searchParams.error && cancelErrorMessages[searchParams.error] ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {cancelErrorMessages[searchParams.error]}
        </div>
      ) : null}

      <div className="rounded-3xl bg-brand-gradient p-6 text-white shadow-card">
        <p className="text-sm text-white/70">Your membership</p>
        {active ? (
          <>
            <p className="mt-1 font-display text-2xl font-600">{active.membership.package.name}</p>
            <div className="mt-4 flex flex-wrap gap-6 text-sm">
              <div>
                <p className="text-white/60">Classes left in this package</p>
                <p className="text-lg font-600">
                  {active.membership.creditsRemaining === null
                    ? "Unlimited"
                    : active.membership.creditsRemaining}
                </p>
              </div>
              <div>
                <p className="text-white/60">Renews / ends</p>
                <p className="text-lg font-600">{formatDay(active.membership.endsAt)}</p>
              </div>
              {profile && profile.makeupCredits > 0 ? (
                <div>
                  <p className="text-white/60">Makeup credits</p>
                  <p className="text-lg font-600">{profile.makeupCredits}</p>
                </div>
              ) : null}
            </div>
            {active.membership.billingType === "recurring" ? (
              subscriptionCancelAt ? (
                <p className="mt-4 text-xs text-white/70">
                  Autopay is canceled — your last charge was your final one, and access ends{" "}
                  {formatDay(subscriptionCancelAt)}.
                </p>
              ) : (
                <CancelSubscriptionButton membershipId={active.membership.id} />
              )
            ) : null}
          </>
        ) : (
          <>
            <p className="mt-1 font-display text-2xl font-600">No active package</p>
            {future ? (
              <p className="mt-1 text-sm text-white/70">
                Your {future.membership.package.name} package starts {formatDay(future.membership.startsAt)} —
                you can already book classes from that date onward.
              </p>
            ) : null}
            {profile && profile.makeupCredits > 0 ? (
              <p className="mt-1 text-sm text-white/70">
                You still have {profile.makeupCredits} banked makeup credit
                {profile.makeupCredits === 1 ? "" : "s"} — they&apos;ll be ready to use
                once you have an active package again.
              </p>
            ) : null}
            <Link href="/portal/packages" className="mt-4 inline-flex btn bg-white text-magenta-deep">
              Browse packages
            </Link>
          </>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card p-5">
          <p className="text-sm text-ink/50">Next class</p>
          {upcoming ? (
            <>
              <p className="mt-1 font-600">{upcoming.session.classType.name}</p>
              <p className="text-sm text-ink/50">
                {upcoming.session.location.name} · {formatDay(upcoming.session.startsAt)}{" "}
                {formatTime(upcoming.session.startsAt)}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink/40">
              Nothing booked.{" "}
              <Link href="/portal/schedule" className="text-magenta">See the schedule.</Link>
            </p>
          )}
        </div>
        <div className="card flex flex-col justify-between p-5">
          <p className="text-sm text-ink/50">Ready to move?</p>
          <Link href="/portal/schedule" className="btn-primary mt-3 w-fit">
            Book a class
          </Link>
        </div>
      </div>

      {current.rows.length > 0 ? (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-600">Leaderboard</h2>
            <Link href="/portal/leaderboard" className="text-sm font-semibold text-magenta">
              See full leaderboard →
            </Link>
          </div>
          <Leaderboard currentLabel={current.label} rows={current.rows} lastMonth={lastMonth} limit={5} />
        </div>
      ) : null}
    </div>
  );
}
