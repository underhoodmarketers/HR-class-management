import "server-only";
import { and, count, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  bookings,
  classSessions,
  dropInInvites,
  memberships,
  packageLocations,
  zellePayments,
} from "@/db/schema";
import { closeDropInForClass } from "./queries";
import { logError } from "./logging";

/**
 * A Drop-In is bought for one specific class, picked at checkout — this is
 * how far ahead that class can be (the Drop-In's own 30-day window).
 */
export const DROP_IN_BOOKING_HORIZON_DAYS = 30;

/**
 * Seats spoken for without a booking row yet: a pending Zelle Drop-In
 * request holds its class's seat until an admin approves or rejects it,
 * and a pending friend invite holds the seat for the class the buyer
 * picked for the group. Every capacity check adds these to the booked
 * count so a held seat can't be sold twice.
 */
export async function getHeldSeatCounts(sessionIds: number[]): Promise<Map<number, number>> {
  const held = new Map<number, number>();
  if (sessionIds.length === 0) return held;
  const [zelleHolds, inviteHolds] = await Promise.all([
    db
      .select({ sessionId: zellePayments.sessionId, n: count() })
      .from(zellePayments)
      .where(and(inArray(zellePayments.sessionId, sessionIds), eq(zellePayments.status, "pending")))
      .groupBy(zellePayments.sessionId),
    db
      .select({ sessionId: dropInInvites.sessionId, n: count() })
      .from(dropInInvites)
      .where(and(inArray(dropInInvites.sessionId, sessionIds), eq(dropInInvites.status, "pending")))
      .groupBy(dropInInvites.sessionId),
  ]);
  for (const row of [...zelleHolds, ...inviteHolds]) {
    if (row.sessionId === null) continue;
    held.set(row.sessionId, (held.get(row.sessionId) ?? 0) + Number(row.n));
  }
  return held;
}

async function getBookedCounts(sessionIds: number[]): Promise<Map<number, number>> {
  const booked = new Map<number, number>();
  if (sessionIds.length === 0) return booked;
  const rows = await db
    .select({ sessionId: bookings.sessionId, n: count() })
    .from(bookings)
    .where(and(inArray(bookings.sessionId, sessionIds), eq(bookings.status, "booked")))
    .groupBy(bookings.sessionId);
  for (const r of rows) booked.set(r.sessionId, Number(r.n));
  return booked;
}

export type DropInClassOption = {
  id: number;
  startsAt: Date;
  classTypeName: string;
  instructor: string | null;
  seatsLeft: number;
};

/**
 * Upcoming classes at a studio that a Drop-In could be bought for: not
 * canceled, not started, inside the window (the next 30 days by default,
 * or a promo code's class dates), with at least one seat left after
 * bookings and holds.
 */
export async function listDropInClassOptions(opts: {
  locationId: number;
  from?: Date;
  until?: Date;
}): Promise<DropInClassOption[]> {
  const now = new Date();
  const from = opts.from && opts.from > now ? opts.from : now;
  const until = opts.until ?? new Date(now.getTime() + DROP_IN_BOOKING_HORIZON_DAYS * 24 * 60 * 60 * 1000);
  if (until <= from) return [];

  const sessions = await db.query.classSessions.findMany({
    where: and(
      eq(classSessions.locationId, opts.locationId),
      eq(classSessions.canceled, false),
      gt(classSessions.startsAt, from),
      lte(classSessions.startsAt, until)
    ),
    with: { classType: true },
    orderBy: [classSessions.startsAt],
  });
  const ids = sessions.map((s) => s.id);
  const [booked, held] = await Promise.all([getBookedCounts(ids), getHeldSeatCounts(ids)]);

  return sessions
    .map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      classTypeName: s.classType.name,
      instructor: s.instructor,
      seatsLeft: s.capacity - (booked.get(s.id) ?? 0) - (held.get(s.id) ?? 0),
    }))
    .filter((s) => s.seatsLeft > 0);
}

/**
 * Server-side check of the class a Drop-In checkout picked — never trust
 * the client's list: it must exist, not be canceled or started, be at a
 * studio the package allows, fall inside the window, and still have
 * enough seats for everyone it's for (the buyer plus any friends).
 */
export async function validateDropInClass(opts: {
  packageId: number;
  sessionId: number;
  seatsNeeded: number;
  from?: Date;
  until?: Date;
}): Promise<{ ok: true; session: typeof classSessions.$inferSelect } | { ok: false; error: string }> {
  const session = await db.query.classSessions.findFirst({ where: eq(classSessions.id, opts.sessionId) });
  const now = new Date();
  if (!session || session.canceled || session.startsAt <= now) {
    return { ok: false, error: "That class isn't available any more — please pick another." };
  }

  const allowed = await db
    .select({ locationId: packageLocations.locationId })
    .from(packageLocations)
    .where(eq(packageLocations.packageId, opts.packageId));
  if (allowed.length > 0 && !allowed.some((l) => l.locationId === session.locationId)) {
    return { ok: false, error: "That class isn't at a studio this package covers." };
  }

  const until = opts.until ?? new Date(now.getTime() + DROP_IN_BOOKING_HORIZON_DAYS * 24 * 60 * 60 * 1000);
  if ((opts.from && session.startsAt < opts.from) || session.startsAt > until) {
    return { ok: false, error: "That class is outside the dates this Drop-In can be used for." };
  }

  const [booked, held] = await Promise.all([getBookedCounts([session.id]), getHeldSeatCounts([session.id])]);
  const seatsLeft = session.capacity - (booked.get(session.id) ?? 0) - (held.get(session.id) ?? 0);
  if (seatsLeft < opts.seatsNeeded) {
    return {
      ok: false,
      error:
        seatsLeft <= 0
          ? "That class just filled up — please pick another."
          : `That class only has ${seatsLeft} spot${seatsLeft === 1 ? "" : "s"} left — pick another or buy fewer.`,
    };
  }

  return { ok: true, session };
}

/**
 * Books the class a Drop-In was bought for, as part of its payment (card
 * checkout, Zelle approval, or a friend accepting their invite). Capacity
 * is NOT re-checked here: the seat was already checked at checkout and,
 * for Zelle/invites, held since — and the customer has paid. If the class
 * did somehow overfill (two checkouts racing for the last seat), it's
 * booked anyway and flagged in the error log for staff to sort out.
 * Returns false (and books nothing) if the class was canceled or has
 * already started, leaving the Drop-In unbooked for the customer to use.
 */
export async function bookDropInClass(opts: {
  userId: number;
  membershipId: number;
  sessionId: number;
}): Promise<boolean> {
  const session = await db.query.classSessions.findFirst({ where: eq(classSessions.id, opts.sessionId) });
  if (!session || session.canceled || session.startsAt <= new Date()) return false;

  const already = await db.query.bookings.findFirst({
    where: and(
      eq(bookings.sessionId, opts.sessionId),
      eq(bookings.userId, opts.userId),
      eq(bookings.status, "booked")
    ),
  });
  if (already) return true;

  await db.insert(bookings).values({
    userId: opts.userId,
    sessionId: opts.sessionId,
    membershipId: opts.membershipId,
    status: "booked",
    fromMakeupCredit: false,
  });
  await db
    .update(memberships)
    .set({ creditsRemaining: sql`GREATEST(0, ${memberships.creditsRemaining} - 1)` })
    .where(and(eq(memberships.id, opts.membershipId), sql`${memberships.creditsRemaining} IS NOT NULL`));
  await closeDropInForClass(opts.membershipId, session.endsAt);

  const booked = await getBookedCounts([session.id]);
  if ((booked.get(session.id) ?? 0) > session.capacity) {
    await logError({
      source: "drop_in_overbooked",
      message: `Class ${session.id} is over capacity after a paid Drop-In booking`,
      context: { sessionId: session.id, capacity: session.capacity, booked: booked.get(session.id), userId: opts.userId },
    });
  }
  return true;
}
