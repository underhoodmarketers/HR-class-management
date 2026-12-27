"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookings, classSessions, memberships, users } from "@/db/schema";
import { requireUser } from "@/lib/guards";
import { getActiveMembership, closeDropInForClass, reopenDropIns } from "@/lib/queries";
import { getHeldSeatCounts } from "@/lib/dropInClasses";
import { DROP_IN_PACKAGE_NAME } from "@/lib/utils";

export async function bookClass(formData: FormData) {
  const session = await requireUser();
  const sessionId = Number(formData.get("sessionId"));

  const active = await getActiveMembership(session.userId, { requireStarted: false });
  if (!active) return;

  const { membership, allowedLocationIds } = active;

  const classSession = await db.query.classSessions.findFirst({
    where: eq(classSessions.id, sessionId),
    with: { bookings: true },
  });
  if (!classSession || classSession.canceled) return;

  // A queued package can be pre-booked ahead for classes on/after its own
  // start date — just not for classes before it starts.
  if (classSession.startsAt < membership.startsAt) return;
  // A Drop-In covers one class inside its own window (30 days, or a promo
  // code's class window like a trial week) — not any class after it ends.
  if (membership.package.name === DROP_IN_PACKAGE_NAME && classSession.startsAt > membership.endsAt) return;

  // Location must be allowed by the package (empty list = all studios).
  if (allowedLocationIds.length && !allowedLocationIds.includes(classSession.locationId)) {
    return;
  }

  // Already booked?
  const existing = classSession.bookings.find(
    (b) => b.userId === session.userId && b.status === "booked"
  );
  if (existing) return;

  // Capacity check.
  const bookedCount = classSession.bookings.filter((b) => b.status === "booked").length;
  // Seats held for paid-but-not-yet-booked Drop-Ins (pending Zelle, pending
  // friend invites) are taken too.
  const heldCount = (await getHeldSeatCounts([classSession.id])).get(classSession.id) ?? 0;
  if (bookedCount + heldCount >= classSession.capacity) return;

  // Purchased packages (not admin-added ones, which set dates deliberately)
  // don't start their clock until the customer's first booked class, so
  // nobody loses days sitting on an unbooked package — unless they already
  // picked an explicit start date at checkout, which takes precedence.
  let isFirstBookingEver = false;
  if (["one_time", "recurring", "zelle"].includes(membership.billingType)) {
    const [{ count: priorBookings }] = await db
      .select({ count: count() })
      .from(bookings)
      .where(eq(bookings.membershipId, membership.id));
    isFirstBookingEver = priorBookings === 0;
  }

  // Credit check (null credits = unlimited). "auto" (the default, and the
  // only option when just one type is available) keeps the old waterfall:
  // draw from the package's own credits first, falling back to the
  // never-expiring makeup pool only once those run out. When both are
  // available, the customer can explicitly choose which to use.
  const isDropIn = membership.package.name === DROP_IN_PACKAGE_NAME;
  const user = await db.query.users.findFirst({
    where: eq(users.id, session.userId),
    columns: { makeupCredits: true },
  });
  const hasRegularCredit = membership.creditsRemaining === null || membership.creditsRemaining > 0;
  const hasMakeupCredit = !isDropIn && Boolean(user && user.makeupCredits > 0);

  const creditSource = String(formData.get("creditSource") || "auto");
  let fromMakeupCredit = false;
  if (creditSource === "makeup") {
    if (!hasMakeupCredit) return;
    fromMakeupCredit = true;
  } else if (creditSource === "regular") {
    if (!hasRegularCredit) return;
    fromMakeupCredit = false;
  } else {
    if (!hasRegularCredit) {
      if (!hasMakeupCredit) return;
      fromMakeupCredit = true;
    }
  }

  await db.insert(bookings).values({
    userId: session.userId,
    sessionId,
    membershipId: membership.id,
    status: "booked",
    fromMakeupCredit,
  });

  if (fromMakeupCredit) {
    await db
      .update(users)
      .set({ makeupCredits: sql`${users.makeupCredits} - 1` })
      .where(eq(users.id, session.userId));
  } else if (membership.creditsRemaining !== null) {
    await db
      .update(memberships)
      .set({
        creditsRemaining: sql`${memberships.creditsRemaining} - 1`,
      })
      .where(eq(memberships.id, membership.id));
    // A Drop-In is a single-use credit — once it's drawn on, close it out
    // with its last day set to the class it was used for, rather than
    // leaving it sitting "active" with zero credits for 30 days.
    if (isDropIn) await closeDropInForClass(membership.id, classSession.endsAt);
  }

  // Only collapse to "starts now" if the membership was already usable
  // today — a queued future membership being pre-booked ahead (allowed
  // above) must keep its computed future start date, not have it dragged
  // back to today just because this happens to be its first booking.
  if (isFirstBookingEver && !membership.startDateConfirmed && membership.startsAt <= new Date()) {
    const startsAt = new Date();
    // durationDays counts the start day itself as day 1.
    const endsAt = new Date(
      startsAt.getTime() + (membership.package.durationDays - 1) * 24 * 60 * 60 * 1000
    );
    await db.update(memberships).set({ startsAt, endsAt }).where(eq(memberships.id, membership.id));
  }

  revalidatePath("/portal/schedule");
  revalidatePath("/portal/bookings");
  revalidatePath("/portal");
}

export async function cancelBooking(formData: FormData) {
  const session = await requireUser();
  const bookingId = Number(formData.get("bookingId"));

  const booking = await db.query.bookings.findFirst({
    where: and(eq(bookings.id, bookingId), eq(bookings.userId, session.userId)),
    with: { session: true, membership: { with: { package: true } } },
  });
  if (!booking || booking.status !== "booked") return;
  // Once the class has actually happened, it's an attendance record, not a
  // booking to back out of — no more canceling (and no credit refund) after it ends.
  if (booking.session.endsAt <= new Date()) return;

  await db.update(bookings).set({ status: "canceled" }).where(eq(bookings.id, bookingId));

  // Refund the credit to wherever it was drawn from.
  if (booking.fromMakeupCredit) {
    await db
      .update(users)
      .set({ makeupCredits: sql`${users.makeupCredits} + 1` })
      .where(eq(users.id, session.userId));
  } else if (booking.fromOwedCredit) {
    await db
      .update(users)
      .set({ creditsOwed: sql`GREATEST(0, ${users.creditsOwed} - 1)` })
      .where(eq(users.id, session.userId));
  } else if (booking.membershipId) {
    await db
      .update(memberships)
      .set({ creditsRemaining: sql`${memberships.creditsRemaining} + 1` })
      .where(
        and(
          eq(memberships.id, booking.membershipId),
          sql`${memberships.creditsRemaining} IS NOT NULL`
        )
      );
    // Undo the close-out from bookClass — a canceled booking gives the
    // Drop-In its one credit back, so it needs to be usable again.
    await reopenDropIns([booking.membershipId]);
  }

  revalidatePath("/portal/schedule");
  revalidatePath("/portal/bookings");
  revalidatePath("/portal");
}
