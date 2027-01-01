"use server";
import { currentWaiver, isMinorDob } from "@/lib/waiver";

import { revalidatePath } from "next/cache";
import { currentBaseUrl } from "@/lib/tenant";
import { redirect } from "next/navigation";
import { eq, sql, count, and, lt, gte, inArray, desc, ne, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  bookings,
  classSessions,
  classSessionInstructors,
  classTypes,
  instructorLocations,
  instructorPayouts,
  locationExpenses,
  locationRevenueHistory,
  locations,
  memberships,
  packages,
  packageLocations,
  promoCodes,
  promoCodePackages,
  promoCodeCustomers,
  promoCodeLocations,
  users,
  userLocations,
  waiverSignatures,
  waiverTemplate,
  zellePayments,
} from "@/db/schema";
import { requireAdmin } from "@/lib/guards";
import { hashPassword } from "@/lib/auth";
import { bookDropInClass, getHeldSeatCounts } from "@/lib/dropInClasses";
import { contactErrorCode, formatPhone } from "@/lib/contact";
import { createPendingReferral } from "@/lib/referrals";
import {
  getActiveMembership,
  closeDropInForClass,
  reopenDropIns,
  rolloverUnusedCredits,
  applyOwedCredits,
  computeMembershipWindow,
  getAmountPaidCents,
  type AttendanceSlot,
} from "@/lib/queries";
import {
  fromStudioTime,
  addStudioWeeks,
  addStudioDays,
  studioDateKey,
  daysBetweenDateKeys,
  studioWeekday,
  studioClock,
  withStudioClock,
} from "@/lib/utils";
import { randomUUID } from "crypto";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { sendPackagePurchaseEmail, sendBulkEmail, sendSingleEmail, studioSender } from "@/lib/email";
import { logAudit, logError } from "@/lib/logging";
import { isEnabledPartner } from "@/lib/partnerSettings";
import { currencyCode } from "@/lib/utils";

/**
 * Returns credits to members holding active bookings on the given sessions,
 * then marks those bookings canceled so a credit is never refunded twice.
 *
 * Unlimited memberships (creditsRemaining === null) are skipped — they have no
 * credit balance to restore.
 *
 * Must be called BEFORE deleting the sessions, since deleting a session
 * cascades its bookings away.
 */
async function refundBookingsForSessions(sessionIds: number[]): Promise<number[]> {
  if (sessionIds.length === 0) return [];

  const affected = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(inArray(bookings.sessionId, sessionIds), eq(bookings.status, "booked"))
    );

  if (affected.length === 0) return [];

  // Drop-Ins whose one class is being canceled get reopened below, once
  // their credit is back.
  const refundedMembershipIds = (
    await db
      .select({ membershipId: bookings.membershipId })
      .from(bookings)
      .where(
        and(
          inArray(bookings.sessionId, sessionIds),
          eq(bookings.status, "booked"),
          eq(bookings.fromMakeupCredit, false),
          eq(bookings.fromOwedCredit, false)
        )
      )
  )
    .map((b) => b.membershipId)
    .filter((id): id is number => id !== null);

  const sessionIdList = sql.join(
    sessionIds.map((id) => sql`${id}`),
    sql`, `
  );

  // Refund membership credits — only for bookings that didn't draw from
  // the makeup pool or go on the customer's tab.
  await db.execute(sql`
    UPDATE memberships m
    SET credits_remaining = m.credits_remaining + sub.refunds
    FROM (
      SELECT membership_id, COUNT(*)::int AS refunds
      FROM bookings
      WHERE session_id IN (${sessionIdList})
        AND status = 'booked'
        AND membership_id IS NOT NULL
        AND from_makeup_credit = false
        AND from_owed_credit = false
      GROUP BY membership_id
    ) sub
    WHERE m.id = sub.membership_id
      AND m.credits_remaining IS NOT NULL
  `);
  await reopenDropIns(refundedMembershipIds);

  // Refund makeup credits — for bookings that did.
  await db.execute(sql`
    UPDATE users u
    SET makeup_credits = u.makeup_credits + sub.refunds
    FROM (
      SELECT user_id, COUNT(*)::int AS refunds
      FROM bookings
      WHERE session_id IN (${sessionIdList})
        AND status = 'booked'
        AND from_makeup_credit = true
      GROUP BY user_id
    ) sub
    WHERE u.id = sub.user_id
  `);

  // Clear the "owed" debt for bookings that went on the customer's tab —
  // clamped at 0 in case a purchase already repaid it since.
  await db.execute(sql`
    UPDATE users u
    SET credits_owed = GREATEST(0, u.credits_owed - sub.refunds)
    FROM (
      SELECT user_id, COUNT(*)::int AS refunds
      FROM bookings
      WHERE session_id IN (${sessionIdList})
        AND status = 'booked'
        AND from_owed_credit = true
      GROUP BY user_id
    ) sub
    WHERE u.id = sub.user_id
  `);

  await db
    .update(bookings)
    .set({ status: "canceled" })
    .where(
      and(inArray(bookings.sessionId, sessionIds), eq(bookings.status, "booked"))
    );

  return affected.map((b) => b.id);
}

/**
 * The instructor picker submits an instructor account id — this resolves it
 * to the account (or null, for "no specific instructor"), so callers get
 * both the id to assign and the name to store as the display label.
 */
async function resolveInstructor(formData: FormData) {
  const instructorId = Number(formData.get("instructorId")) || null;
  if (!instructorId) return { assignedInstructorId: null, instructor: null };

  const row = await db.query.users.findFirst({
    where: and(eq(users.id, instructorId), eq(users.role, "instructor")),
    columns: { id: true, name: true },
  });
  return row
    ? { assignedInstructorId: row.id, instructor: row.name }
    : { assignedInstructorId: null, instructor: null };
}

/**
 * Extra instructors (beyond the one primary assignedInstructorId) who
 * should also see this class in their portal — e.g. a covering or
 * shadowing instructor. Excludes the primary so it's never duplicated
 * across both mechanisms.
 */
function resolveCoInstructorIds(formData: FormData, primaryId: number | null): number[] {
  return [
    ...new Set(
      formData
        .getAll("coInstructorIds")
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0 && n !== primaryId)
    ),
  ];
}

// ---------- Class sessions ----------
export async function createSession(formData: FormData) {
  const admin = await requireAdmin();
  const classTypeId = Number(formData.get("classTypeId"));
  const locationId = Number(formData.get("locationId"));
  const startValue = String(formData.get("startsAt") || "");
  const start = fromStudioTime(startValue);
  const durationMin = Number(formData.get("durationMin") || 60);
  const capacity = Number(formData.get("capacity") || 20);
  const { instructor, assignedInstructorId } = await resolveInstructor(formData);
  const coInstructorIds = resolveCoInstructorIds(formData, assignedInstructorId);

  // Optional: repeat weekly through this date. Blank = just the picked date(s), once.
  const endDateValue = String(formData.get("endDate") || "");
  const repeatUntil = endDateValue ? fromStudioTime(`${endDateValue}T23:59`) : null;

  // Optional extra weekdays: a series can run e.g. Mon + Wed each week.
  const extraDays = formData
    .getAll("weekdays")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 6);

  if (
    !classTypeId ||
    !locationId ||
    isNaN(start.getTime()) ||
    (endDateValue && isNaN(repeatUntil!.getTime())) ||
    (repeatUntil && repeatUntil.getTime() < start.getTime())
  ) {
    redirect("/admin/calendar?error=invalid");
  }

  const startDay = studioWeekday(start);
  // If specific weekdays were checked, classes run only on those days —
  // NOT also on whatever weekday the start date happens to fall on. With
  // nothing checked, fall back to the start date's own weekday.
  const days = extraDays.length > 0 ? Array.from(new Set(extraDays)).sort() : [startDay];

  // Cap at a year of weekly classes so a mistyped far-future end date can't
  // create an unbounded number of rows.
  const maxWeeks = repeatUntil ? 52 : 1;

  const rows = [];
  for (const day of days) {
    // Roll forward (never backward) from the start date to that weekday's
    // first occurrence, e.g. picking a Monday start for a Tuesday class
    // aligns the first class to the following Tuesday, not the Monday.
    const forwardOffset = (day - startDay + 7) % 7;
    const firstOccurrence = addStudioDays(start, forwardOffset);

    for (let week = 0; week < maxWeeks; week++) {
      const s = addStudioWeeks(firstOccurrence, week);
      if (Number.isNaN(s.getTime())) continue;
      if (repeatUntil && s.getTime() > repeatUntil.getTime()) continue;
      rows.push({
        classTypeId,
        locationId,
        startsAt: s,
        endsAt: new Date(s.getTime() + durationMin * 60 * 1000),
        capacity,
        instructor,
        assignedInstructorId,
        seriesId: null as string | null,
      });
    }
  }

  const isSeries = rows.length > 1;
  if (isSeries) {
    const seriesId = randomUUID().slice(0, 36);
    for (const row of rows) row.seriesId = seriesId;
  }

  rows.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const inserted = await db.insert(classSessions).values(rows).returning({ id: classSessions.id });

  if (coInstructorIds.length > 0) {
    await db.insert(classSessionInstructors).values(
      inserted.flatMap((s) => coInstructorIds.map((instructorId) => ({ sessionId: s.id, instructorId })))
    );
  }

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "create_session",
    targetType: "class_session",
    details: { classTypeId, locationId, count: rows.length, isSeries },
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/admin");
  redirect(`/admin/calendar?created=${rows.length}`);
}

export async function editSession(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const scope = String(formData.get("scope") || "one"); // "one" | "series"
  const startValue = String(formData.get("startsAt") || "");
  const start = fromStudioTime(startValue);
  const durationMin = Number(formData.get("durationMin") || 60);
  const capacity = Number(formData.get("capacity") || 20);
  const { instructor, assignedInstructorId } = await resolveInstructor(formData);
  const coInstructorIds = resolveCoInstructorIds(formData, assignedInstructorId);
  const locationId = Number(formData.get("locationId"));

  const existing = await db.query.classSessions.findFirst({
    where: eq(classSessions.id, id),
  });
  if (!existing || Number.isNaN(start.getTime())) {
    redirect("/admin/calendar?error=invalid");
  }

  async function replaceCoInstructors(sessionIds: number[]) {
    await db.delete(classSessionInstructors).where(inArray(classSessionInstructors.sessionId, sessionIds));
    if (coInstructorIds.length > 0) {
      await db
        .insert(classSessionInstructors)
        .values(sessionIds.flatMap((sessionId) => coInstructorIds.map((instructorId) => ({ sessionId, instructorId }))));
    }
  }

  if (scope === "series" && existing.seriesId) {
    // Shift the whole remaining series by the same delta, preserving each
    // class's own date while applying the new time-of-day and details.
    const siblings = await db
      .select()
      .from(classSessions)
      .where(
        and(
          eq(classSessions.seriesId, existing.seriesId),
          gte(classSessions.startsAt, existing.startsAt)
        )
      );

    const newParts = studioClock(start);
    // How many calendar days (studio time) the edited class was moved — e.g.
    // Jan 16 → Jan 2 is -14. Every later class in the series moves by the
    // same number of days, so the weekly pattern is kept. Previously the
    // date part of the edit was silently dropped and only the time applied.
    const dayShift = daysBetweenDateKeys(studioDateKey(existing.startsAt), studioDateKey(start));
    for (const sib of siblings) {
      const s = withStudioClock(addStudioDays(sib.startsAt, dayShift), newParts.hour, newParts.minute);
      await db
        .update(classSessions)
        .set({
          startsAt: s,
          endsAt: new Date(s.getTime() + durationMin * 60 * 1000),
          capacity,
          instructor,
          assignedInstructorId,
          locationId: locationId || sib.locationId,
        })
        .where(eq(classSessions.id, sib.id));
    }
    await replaceCoInstructors(siblings.map((sib) => sib.id));
    await logAudit({
      actorId: admin.userId,
      actorName: admin.name,
      action: "edit_session",
      targetType: "class_session",
      targetId: id,
      details: { scope: "series", count: siblings.length, dayShift },
    });
    revalidatePath("/admin/calendar");
    revalidatePath("/admin");
    redirect(`/admin/calendar?updated=${siblings.length}`);
  }

  await replaceCoInstructors([id]);
  await db
    .update(classSessions)
    .set({
      startsAt: start,
      endsAt: new Date(start.getTime() + durationMin * 60 * 1000),
      capacity,
      instructor,
      assignedInstructorId,
      locationId: locationId || existing.locationId,
      // Editing a single class detaches it so future series edits skip it.
      seriesId: scope === "one" ? null : existing.seriesId,
    })
    .where(eq(classSessions.id, id));

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "edit_session",
    targetType: "class_session",
    targetId: id,
    details: { scope: "one" },
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/admin");
  redirect("/admin/calendar?updated=1");
}

export async function deleteSeries(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const existing = await db.query.classSessions.findFirst({
    where: eq(classSessions.id, id),
  });
  if (!existing?.seriesId) {
    redirect("/admin/calendar?error=not_series");
  }

  // Only remove this class and everything after it — past classes are history.
  const targets = await db
    .select({ id: classSessions.id })
    .from(classSessions)
    .where(
      and(
        eq(classSessions.seriesId, existing.seriesId),
        gte(classSessions.startsAt, existing.startsAt)
      )
    );

  const ids = targets.map((t) => t.id);
  const refunded = await refundBookingsForSessions(ids);
  await db.delete(classSessions).where(inArray(classSessions.id, ids));

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "delete_series",
    targetType: "class_session",
    targetId: id,
    details: { deletedCount: ids.length, refunded: refunded.length },
  });

  revalidatePath("/admin/calendar");
  revalidatePath("/admin");
  redirect(`/admin/calendar?deleted=${ids.length}&refunded=${refunded.length}`);
}

/**
 * Books a customer into a class on staff's behalf — e.g. for a phone or
 * walk-in booking. More permissive than the customer-facing bookClass:
 * doesn't require the customer's package to cover this studio, and still
 * books them even with zero credits (just skips the deduction). Capacity
 * and duplicate-booking checks still apply since those reflect real room
 * limits, not a paywall.
 */
export async function adminBookClass(formData: FormData) {
  await requireAdmin();
  const sessionId = Number(formData.get("sessionId"));
  const userId = Number(formData.get("userId"));
  if (!sessionId || !userId) return;

  const classSession = await db.query.classSessions.findFirst({
    where: eq(classSessions.id, sessionId),
    with: { bookings: true },
  });
  if (!classSession || classSession.canceled) return;

  // Normally one booking per person per class — admin can override to book
  // the same person twice (e.g. a genuine need for a second spot), but only
  // after the UI has confirmed that with them.
  const override = formData.get("override") === "true";
  const alreadyBooked = classSession.bookings.some(
    (b) => b.userId === userId && b.status === "booked"
  );
  if (alreadyBooked && !override) return;

  const bookedCount = classSession.bookings.filter((b) => b.status === "booked").length;
  // Seats held for paid-but-not-yet-booked Drop-Ins (pending Zelle, pending
  // friend invites) are taken too.
  const heldCount = (await getHeldSeatCounts([classSession.id])).get(classSession.id) ?? 0;
  if (bookedCount + heldCount >= classSession.capacity) return;

  // A ClassPass/Gympass visit: paid through that platform, so no package or
  // credit is involved — just a booking marked with the platform.
  if (formData.get("creditSource") === "partner") {
    const partnerUser = await db.query.users.findFirst({
      where: and(eq(users.id, userId), eq(users.role, "customer")),
      columns: { partnerPlatform: true },
    });
    if (!partnerUser || !(await isEnabledPartner(partnerUser.partnerPlatform))) return;
    await db.insert(bookings).values({
      userId,
      sessionId,
      membershipId: null,
      status: "booked",
      partnerPlatform: partnerUser.partnerPlatform,
    });
    revalidatePath("/admin/calendar");
    revalidatePath(`/admin/calendar/session/${sessionId}`);
    revalidatePath("/admin");
    revalidatePath(`/admin/customers/${userId}`);
    return;
  }

  // No package, or no credits left on it, means this customer can't be
  // booked at all — admins can't put a class on someone's tab anymore.
  // Same rule as a customer booking themselves: a package that hasn't
  // started yet (e.g. a trial week starting next Monday) can be booked
  // ahead, but only for classes on/after its own start date.
  const active = await getActiveMembership(userId, { requireStarted: false });
  if (!active) return;
  if (classSession.startsAt < active.membership.startsAt) return;

  const membershipId = active.membership.id;
  // A Drop-In is a standalone single class — never draws from the makeup pool.
  const isDropIn = active.membership.package.isDropIn;
  // ...and only covers a class inside its own window (see bookClass).
  if (isDropIn && classSession.startsAt > active.membership.endsAt) return;
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { makeupCredits: true },
  });
  const hasRegularCredit =
    active.membership.creditsRemaining === null || active.membership.creditsRemaining > 0;
  const hasMakeupCredit = !isDropIn && Boolean(user && user.makeupCredits > 0);

  // "auto" (the default, and the only option when just one type is
  // available) keeps the old waterfall: draw from the package's own
  // credits first, falling back to makeup only once those run out. When
  // both are available, the UI offers an explicit choice.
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

  await db
    .insert(bookings)
    .values({ userId, sessionId, membershipId, status: "booked", fromMakeupCredit });

  if (fromMakeupCredit) {
    await db
      .update(users)
      .set({ makeupCredits: sql`${users.makeupCredits} - 1` })
      .where(eq(users.id, userId));
  } else if (active.membership.creditsRemaining !== null && active.membership.creditsRemaining > 0) {
    await db
      .update(memberships)
      .set({ creditsRemaining: sql`${memberships.creditsRemaining} - 1` })
      .where(eq(memberships.id, active.membership.id));
    // Same as a customer self-booking: a Drop-In is used up by its one
    // class, including when staff check someone in after the fact.
    if (isDropIn) await closeDropInForClass(active.membership.id, classSession.endsAt);
  }

  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/calendar/session/${sessionId}`);
  revalidatePath("/admin");
  revalidatePath(`/admin/customers/${userId}`);
}

/**
 * Cancels a single customer's booking (not the whole class) and refunds
 * their credit to wherever it was drawn from — mirrors the customer's own
 * self-cancel in app/actions/booking.ts, minus the ownership check.
 */
export async function adminCancelBooking(formData: FormData) {
  await requireAdmin();
  const bookingId = Number(formData.get("bookingId"));
  if (!bookingId) return;

  const booking = await db.query.bookings.findFirst({
    where: eq(bookings.id, bookingId),
  });
  if (!booking || booking.status !== "booked") return;

  await db.update(bookings).set({ status: "canceled" }).where(eq(bookings.id, bookingId));

  if (booking.fromMakeupCredit) {
    await db
      .update(users)
      .set({ makeupCredits: sql`${users.makeupCredits} + 1` })
      .where(eq(users.id, booking.userId));
  } else if (booking.fromOwedCredit) {
    await db
      .update(users)
      .set({ creditsOwed: sql`GREATEST(0, ${users.creditsOwed} - 1)` })
      .where(eq(users.id, booking.userId));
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
    await reopenDropIns([booking.membershipId]);
  }

  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/calendar/session/${booking.sessionId}`);
  revalidatePath("/admin");
  revalidatePath(`/admin/customers/${booking.userId}`);
}

export async function cancelSession(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  // Members lose their spot, so give the credits back — remember exactly
  // which bookings this touched, so uncancelSession can restore precisely
  // these later rather than just reopening an empty slot.
  const canceledBookingIds = await refundBookingsForSessions([id]);
  await db
    .update(classSessions)
    .set({
      canceled: true,
      autoCanceledBookingIds: canceledBookingIds.length > 0 ? JSON.stringify(canceledBookingIds) : null,
    })
    .where(eq(classSessions.id, id));
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "cancel_session",
    targetType: "class_session",
    targetId: id,
    details: { refundedBookings: canceledBookingIds.length },
  });
  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/calendar/session/${id}`);
  revalidatePath("/admin");
}

/**
 * Reverses a mistaken cancellation: reopens the slot AND restores exactly
 * the bookings refundBookingsForSessions touched at cancel time, reversing
 * each one's credit refund the same way it was given (membership credit,
 * makeup credit, or owed-credit clearance) — not just blanket "give a
 * credit back", which would double-pay a makeup/owed-credit customer.
 * Only acts on bookings still in "canceled" status, in case one was
 * independently handled since (e.g. a manual admin action) — those are
 * left alone rather than overwritten.
 */
export async function uncancelSession(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));

  const session = await db.query.classSessions.findFirst({ where: eq(classSessions.id, id) });
  if (!session) redirect("/admin/calendar");

  let bookingIds: number[] = [];
  try {
    if (session.autoCanceledBookingIds) bookingIds = JSON.parse(session.autoCanceledBookingIds);
  } catch {
    bookingIds = [];
  }

  let restoredCount = 0;
  if (bookingIds.length > 0) {
    const toRestore = await db.query.bookings.findMany({
      where: and(inArray(bookings.id, bookingIds), eq(bookings.status, "canceled")),
    });

    for (const b of toRestore) {
      if (b.fromMakeupCredit) {
        await db.update(users).set({ makeupCredits: sql`${users.makeupCredits} - 1` }).where(eq(users.id, b.userId));
      } else if (b.fromOwedCredit) {
        await db.update(users).set({ creditsOwed: sql`${users.creditsOwed} + 1` }).where(eq(users.id, b.userId));
      } else if (b.membershipId) {
        await db
          .update(memberships)
          .set({ creditsRemaining: sql`${memberships.creditsRemaining} - 1` })
          .where(and(eq(memberships.id, b.membershipId), sql`${memberships.creditsRemaining} IS NOT NULL`));
        await closeDropInForClass(b.membershipId, session.endsAt);
      }
    }

    if (toRestore.length > 0) {
      await db
        .update(bookings)
        .set({ status: "booked" })
        .where(inArray(bookings.id, toRestore.map((b) => b.id)));
      restoredCount = toRestore.length;
    }
  }

  await db
    .update(classSessions)
    .set({ canceled: false, autoCanceledBookingIds: null })
    .where(eq(classSessions.id, id));

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "uncancel_session",
    targetType: "class_session",
    targetId: id,
    details: { restoredBookings: restoredCount },
  });
  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/calendar/session/${id}`);
  revalidatePath("/admin");
}

export async function deleteSession(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  // Refund before deleting — the delete cascades bookings away.
  await refundBookingsForSessions([id]);
  await db.delete(classSessions).where(eq(classSessions.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "delete_session", targetType: "class_session", targetId: id });
  revalidatePath("/admin/calendar");
  revalidatePath(`/admin/calendar/session/${id}`);
  revalidatePath("/admin");
}

// ---------- Locations ----------
export async function createLocation(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") || "").trim();
  const address = String(formData.get("address") || "") || null;
  if (!name) return;
  const [location] = await db.insert(locations).values({ name, address }).returning();
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_location", targetType: "location", targetId: location.id, details: { name } });
  revalidatePath("/admin/locations");
}

export async function toggleLocation(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  await db
    .update(locations)
    .set({ active: sql`NOT ${locations.active}` })
    .where(eq(locations.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "toggle_location", targetType: "location", targetId: id });
  revalidatePath("/admin/locations");
}

export async function updateLocation(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") || "").trim();
  const address = String(formData.get("address") || "").trim();
  const capRaw = String(formData.get("registrationCap") || "").trim();
  const registrationCap = capRaw ? Math.trunc(Number(capRaw)) : null;
  if (!name) {
    redirect("/admin/locations?error=name_required");
  }
  if (registrationCap !== null && (isNaN(registrationCap) || registrationCap < 1)) {
    redirect("/admin/locations?error=cap_invalid");
  }
  await db
    .update(locations)
    .set({ name, address: address || null, registrationCap })
    .where(eq(locations.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "update_location", targetType: "location", targetId: id, details: { name, registrationCap } });
  revalidatePath("/admin/locations");
  redirect("/admin/locations?saved=1");
}

export async function deleteLocation(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const now = new Date();

  // Past classes (and the bookings on them) are attendance history and must
  // survive. They still reference this studio, so the row can't always be
  // removed outright — clear everything upcoming, then decide.
  const [{ count: pastCount }] = await db
    .select({ count: count() })
    .from(classSessions)
    .where(
      and(eq(classSessions.locationId, id), lt(classSessions.startsAt, now))
    );

  // Refund credits for upcoming bookings BEFORE the sessions disappear.
  const future = await db
    .select({ id: classSessions.id })
    .from(classSessions)
    .where(
      and(eq(classSessions.locationId, id), gte(classSessions.startsAt, now))
    );
  const refunded = await refundBookingsForSessions(future.map((s) => s.id));

  // Deleting a session cascades to its bookings, releasing those future slots.
  const removed = await db
    .delete(classSessions)
    .where(
      and(eq(classSessions.locationId, id), gte(classSessions.startsAt, now))
    )
    .returning({ id: classSessions.id });

  // The studio should no longer be sellable through any package.
  await db.delete(packageLocations).where(eq(packageLocations.locationId, id));

  if (pastCount > 0) {
    // Keep the row so historic classes still resolve a studio name.
    await db
      .update(locations)
      .set({ active: false, archivedAt: now })
      .where(eq(locations.id, id));
  } else {
    // No history to protect — remove it entirely.
    await db.delete(locations).where(eq(locations.id, id));
  }

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: pastCount > 0 ? "archive_location" : "delete_location",
    targetType: "location",
    targetId: id,
    details: { removed: removed.length, past: pastCount, refunded: refunded.length },
  });

  revalidatePath("/admin/locations");
  revalidatePath("/admin/calendar");
  revalidatePath("/admin");
  redirect(
    `/admin/locations?${pastCount > 0 ? "archived" : "deleted"}=1&removed=${
      removed.length
    }&past=${pastCount}&refunded=${refunded.length}`
  );
}

// ---------- Class types ----------
export async function createClassType(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") || "").trim();
  const color = String(formData.get("color") || "#C2185B");
  const description = String(formData.get("description") || "") || null;
  if (!name) return;
  const [classType] = await db.insert(classTypes).values({ name, color, description }).returning();
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_class_type", targetType: "class_type", targetId: classType.id, details: { name } });
  revalidatePath("/admin/locations");
}

export async function updateClassType(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") || "").trim().slice(0, 160);
  const rawColor = String(formData.get("color") || "");
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#C2185B";
  const description = String(formData.get("description") || "").trim() || null;
  if (!id || !name) return;
  await db.update(classTypes).set({ name, color, description }).where(eq(classTypes.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "update_class_type", targetType: "class_type", targetId: id, details: { name, color } });
  revalidatePath("/admin/locations");
  revalidatePath("/admin/calendar");
}

/**
 * Deletes a class type only when no class (past or upcoming) uses it.
 * Deleting the row would cascade to every class of that type and all
 * their bookings, so a type in use is never removed here.
 */
export async function deleteClassType(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const [{ total }] = await db
    .select({ total: count() })
    .from(classSessions)
    .where(eq(classSessions.classTypeId, id));
  if (total > 0) redirect(`/admin/locations?error=class_type_in_use&n=${total}`);
  const [removed] = await db.delete(classTypes).where(eq(classTypes.id, id)).returning({ name: classTypes.name });
  if (removed) {
    await logAudit({ actorId: admin.userId, actorName: admin.name, action: "delete_class_type", targetType: "class_type", targetId: id, details: { name: removed.name } });
  }
  revalidatePath("/admin/locations");
  redirect("/admin/locations?classTypeDeleted=1");
}

// ---------- Packages ----------
export async function createPackage(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "") || null;
  const priceCents = Math.round(Number(formData.get("price") || 0) * 100);
  // A Drop-In is always one class, bought for a specific date, never autopay.
  const isDropIn = formData.get("isDropIn") === "on";
  const unlimited = !isDropIn && formData.get("unlimited") === "on";
  const credits = isDropIn ? 1 : unlimited ? null : Number(formData.get("credits") || 0) || null;
  const durationDays = Number(formData.get("durationDays") || 30);
  const locationIds = formData.getAll("locationIds").map((v) => Number(v));

  // Autopay is optional: both fields must be set together, or neither.
  const recurringPrice = isDropIn ? 0 : Number(formData.get("recurringPrice") || 0);
  const billingWeeks = Number(formData.get("billingWeeks") || 0);
  const recurringPriceCents = recurringPrice > 0 && billingWeeks > 0 ? Math.round(recurringPrice * 100) : null;

  if (!name || priceCents < 0) return;

  const [pkg] = await db
    .insert(packages)
    .values({
      name,
      description,
      priceCents,
      isDropIn,
      credits,
      durationDays,
      recurringPriceCents,
      billingWeeks: recurringPriceCents ? billingWeeks : null,
    })
    .returning();

  if (locationIds.length) {
    await db
      .insert(packageLocations)
      .values(locationIds.map((locationId) => ({ packageId: pkg.id, locationId })));
  }
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_package", targetType: "package", targetId: pkg.id, details: { name, priceCents, isDropIn } });
  revalidatePath("/admin/packages");
  revalidatePath("/portal/packages");
}

/** Marks an existing package as the single-class Drop-In, or unmarks it. */
export async function togglePackageDropIn(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const pkg = id ? await db.query.packages.findFirst({ where: eq(packages.id, id) }) : null;
  if (!pkg) return;
  // Only a one-class, non-autopay package can work as a Drop-In.
  if (!pkg.isDropIn && (pkg.credits !== 1 || pkg.recurringPriceCents !== null)) {
    redirect("/admin/packages?error=drop_in_shape");
  }
  await db.update(packages).set({ isDropIn: !pkg.isDropIn }).where(eq(packages.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: pkg.isDropIn ? "unmark_drop_in" : "mark_drop_in", targetType: "package", targetId: id, details: { name: pkg.name } });
  revalidatePath("/admin/packages");
  revalidatePath("/portal/packages");
}

export async function togglePackage(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  await db
    .update(packages)
    .set({ active: sql`NOT ${packages.active}` })
    .where(eq(packages.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "toggle_package", targetType: "package", targetId: id });
  revalidatePath("/admin/packages");
  revalidatePath("/portal/packages");
}

// ---------- Waiver ----------
export async function updateWaiver(formData: FormData) {
  const admin = await requireAdmin();
  const title = String(formData.get("title") || "").trim();
  const body = String(formData.get("body") || "").trim();
  const kind = formData.get("kind") === "minor" ? "minor" : "adult";
  if (!title || !body) return;

  const current = await db.query.waiverTemplate.findFirst({
    where: eq(waiverTemplate.kind, kind),
    orderBy: [desc(waiverTemplate.version)],
  });
  if (current) {
    await db
      .update(waiverTemplate)
      .set({ title, body, version: current.version + 1, updatedAt: new Date() })
      .where(eq(waiverTemplate.id, current.id));
  } else {
    await db.insert(waiverTemplate).values({ kind, title, body, version: 1 });
  }
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "update_waiver", targetType: "waiver_template", details: { kind, version: (current?.version ?? 0) + 1 } });
  revalidatePath("/admin/waiver");
  redirect(`/admin/waiver?saved=${kind}`);
}

// ---------- Promo codes (Stripe coupons + promotion codes) ----------
export async function createPromoCode(formData: FormData) {
  const admin = await requireAdmin();
  if (!(await stripeConfigured())) {
    redirect("/admin/promo-codes?error=stripe_not_configured");
  }

  const code = String(formData.get("code") || "").trim().toUpperCase();
  const discountType = formData.get("discountType") === "amount" ? "amount" : "percent";
  const percentOff = Number(formData.get("percentOff") || 0);
  const amountOff = Number(formData.get("amountOff") || 0); // dollars
  const duration =
    formData.get("duration") === "forever"
      ? "forever"
      : formData.get("duration") === "repeating"
      ? "repeating"
      : "once";
  const durationMonths = Number(formData.get("durationMonths") || 0);
  const expiresAtValue = String(formData.get("expiresAt") || "");
  const maxRedemptions = Number(formData.get("maxRedemptions") || 0);
  const maxUsesPerCustomerRaw = String(formData.get("maxUsesPerCustomer") || "").trim();
  const maxUsesPerCustomer = maxUsesPerCustomerRaw ? Number(maxUsesPerCustomerRaw) : null;
  const classWindowStart = String(formData.get("classWindowStart") || "") || null;
  const classWindowEnd = String(formData.get("classWindowEnd") || "") || null;

  const invalid =
    !code ||
    !validClassWindow(classWindowStart, classWindowEnd) ||
    (discountType === "percent" && (!percentOff || percentOff <= 0 || percentOff > 100)) ||
    (discountType === "amount" && (!amountOff || amountOff <= 0)) ||
    (duration === "repeating" && (!durationMonths || durationMonths < 1)) ||
    (maxUsesPerCustomer !== null && (isNaN(maxUsesPerCustomer) || maxUsesPerCustomer < 1));
  if (invalid) {
    redirect("/admin/promo-codes?error=invalid");
  }

  const packageIds = formData.getAll("packageIds").map(Number).filter((n) => !isNaN(n));
  const customerIds = formData.getAll("customerIds").map(Number).filter((n) => !isNaN(n));
  const locationIds = formData.getAll("locationIds").map(Number).filter((n) => !isNaN(n));

  let couponId: string;
  let promotionCodeId: string;
  try {
    const coupon = await (await getStripe()).coupons.create({
      ...(discountType === "percent"
        ? { percent_off: percentOff }
        : { amount_off: Math.round(amountOff * 100), currency: currencyCode().toLowerCase() }),
      duration,
      ...(duration === "repeating" ? { duration_in_months: durationMonths } : {}),
      name: code,
    });
    couponId = coupon.id;

    const promotionCode = await (await getStripe()).promotionCodes.create({
      coupon: coupon.id,
      code,
      active: true,
      ...(expiresAtValue
        ? { expires_at: Math.floor(fromStudioTime(`${expiresAtValue}T23:59`).getTime() / 1000) }
        : {}),
      ...(maxRedemptions > 0 ? { max_redemptions: maxRedemptions } : {}),
    });
    promotionCodeId = promotionCode.id;
  } catch (err) {
    // Most common cause: that code already exists on another active promotion.
    await logError({
      source: "create_promo_code",
      message: err instanceof Error ? err.message : String(err),
      context: { code, discountType },
    });
    redirect("/admin/promo-codes?error=duplicate");
  }

  const [promoCode] = await db
    .insert(promoCodes)
    .values({
      code,
      stripeCouponId: couponId,
      stripePromotionCodeId: promotionCodeId,
      maxUsesPerCustomer,
      classWindowStart,
      classWindowEnd,
    })
    .returning();

  if (packageIds.length > 0) {
    await db.insert(promoCodePackages).values(packageIds.map((packageId) => ({ promoCodeId: promoCode.id, packageId })));
  }
  if (customerIds.length > 0) {
    await db.insert(promoCodeCustomers).values(customerIds.map((userId) => ({ promoCodeId: promoCode.id, userId })));
  }
  if (locationIds.length > 0) {
    await db.insert(promoCodeLocations).values(locationIds.map((locationId) => ({ promoCodeId: promoCode.id, locationId })));
  }

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_promo_code", targetType: "promo_code", targetId: promoCode.id, details: { code, classWindowStart, classWindowEnd } });

  revalidatePath("/admin/promo-codes");
  redirect("/admin/promo-codes?created=1");
}

/** Both dates set (start ≤ end) or both blank — a half-set window is invalid. */
function validClassWindow(start: string | null, end: string | null): boolean {
  if (!start && !end) return true;
  if (!start || !end || isNaN(Date.parse(start)) || isNaN(Date.parse(end))) return false;
  return start <= end;
}

/**
 * Sets (or clears, with both dates blank) a promo code's class window —
 * the dates a Drop-In bought with it can be used for. Only affects
 * purchases made from now on; existing Drop-Ins keep their own dates.
 */
export async function updatePromoCodeClassWindow(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const classWindowStart = String(formData.get("classWindowStart") || "") || null;
  const classWindowEnd = String(formData.get("classWindowEnd") || "") || null;
  if (!id) return;
  if (!validClassWindow(classWindowStart, classWindowEnd)) {
    redirect("/admin/promo-codes?error=class_window");
  }

  await db.update(promoCodes).set({ classWindowStart, classWindowEnd }).where(eq(promoCodes.id, id));
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "update_promo_code_class_window",
    targetType: "promo_code",
    targetId: id,
    details: { classWindowStart, classWindowEnd },
  });

  revalidatePath("/admin/promo-codes");
  redirect("/admin/promo-codes?saved=1");
}

export async function togglePromoCode(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") || "");
  const active = formData.get("active") === "true";
  if (!id) return;
  await (await getStripe()).promotionCodes.update(id, { active: !active });
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "toggle_promo_code", targetType: "promo_code", details: { stripePromotionCodeId: id, newActive: !active } });
  revalidatePath("/admin/promo-codes");
}

/**
 * Stripe has no real delete for promotion codes, only deactivation — so
 * this deactivates it there (permanently unusable) and removes our own
 * tracking row (restrictions, per-customer usage limit, redemption
 * history). Only promo codes created through this app have a tracking row
 * to delete; ones created directly in Stripe can still be deactivated via
 * the toggle, just not "deleted" here.
 */
export async function deletePromoCode(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;

  const promoCode = await db.query.promoCodes.findFirst({ where: eq(promoCodes.id, id) });
  if (!promoCode) return;

  await (await getStripe()).promotionCodes.update(promoCode.stripePromotionCodeId, { active: false });
  await db.delete(promoCodes).where(eq(promoCodes.id, id));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "delete_promo_code", targetType: "promo_code", targetId: id, details: { code: promoCode.code } });

  revalidatePath("/admin/promo-codes");
}

// ---------- Customers ----------
export async function createCustomer(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const dob = String(formData.get("dob") || "");
  const instagram = String(formData.get("instagram") || "").trim().replace(/^@/, "") || null;
  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));
  const password = String(formData.get("password") || "");
  const signedName = String(formData.get("signedName") || "").trim();
  const guardianRelationship = String(formData.get("guardianRelationship") || "").trim().slice(0, 60) || null;

  // Unlike self-signup, admin-added customers have no minimum age check —
  // this is the intended path for enrolling a minor with a guardian present.
  const invalid =
    name.length < 2 ||
    !email.includes("@") ||
    !phone ||
    !dob ||
    isNaN(Date.parse(dob)) ||
    locationIds.length === 0 ||
    password.length < 8 ||
    !signedName;
  if (invalid) {
    redirect("/admin/customers/new?error=invalid");
  }
  if (isMinorDob(dob) && !guardianRelationship) redirect("/admin/customers/new?error=guardian");
  const contactError = contactErrorCode({ name, email, phone });
  if (contactError) redirect(`/admin/customers/new?error=${contactError}`);

  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) {
    redirect("/admin/customers/new?error=exists");
  }

  const passwordHash = await hashPassword(password);
  const [customer] = await db
    .insert(users)
    .values({ email, passwordHash, name, phone: formatPhone(phone), dob, instagram, role: "customer" })
    .returning();
  await db
    .insert(userLocations)
    .values(locationIds.map((locationId) => ({ userId: customer.id, locationId })));

  // A minor signs the minor waiver (through a parent/guardian) once the studio has one.
  const minorTemplate = isMinorDob(dob) ? await currentWaiver("minor") : null;
  const template = minorTemplate ?? (await currentWaiver("adult"));
  await db.insert(waiverSignatures).values({
    userId: customer.id,
    signedName,
    version: template?.version ?? 1,
    kind: minorTemplate ? "minor" : "adult",
    guardianRelationship: minorTemplate ? guardianRelationship : null,
  });

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_customer", targetType: "customer", targetId: customer.id, details: { name, email } });

  revalidatePath("/admin/customers");
  redirect(`/admin/customers/${customer.id}?created=1`);
}

export async function updateCustomer(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/customers?error=invalid");
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const dob = String(formData.get("dob") || "");
  const instagram = String(formData.get("instagram") || "").trim().replace(/^@/, "") || null;
  const preferredDays = String(formData.get("preferredDays") || "").trim() || null;
  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));

  const invalid =
    !id ||
    name.length < 2 ||
    !email.includes("@") ||
    !phone ||
    !dob ||
    isNaN(Date.parse(dob)) ||
    locationIds.length === 0;
  if (invalid) {
    redirect(`/admin/customers/${id}?error=invalid`);
  }
  const contactError = contactErrorCode({ name, email, phone });
  if (contactError) redirect(`/admin/customers/${id}?error=${contactError}`);

  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing && existing.id !== id) {
    redirect(`/admin/customers/${id}?error=exists`);
  }

  await db
    .update(users)
    .set({ name, email, phone: formatPhone(phone), dob, instagram, preferredDays })
    .where(and(eq(users.id, id), eq(users.role, "customer")));
  await db.delete(userLocations).where(eq(userLocations.userId, id));
  await db
    .insert(userLocations)
    .values(locationIds.map((locationId) => ({ userId: id, locationId })));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "update_customer", targetType: "customer", targetId: id });

  revalidatePath(`/admin/customers/${id}`);
  revalidatePath("/admin/customers");
  redirect(`/admin/customers/${id}?updated=1`);
}

export async function updateCustomerNotes(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/customers?error=invalid");
  const notes = String(formData.get("notes") || "").trim() || null;

  await db
    .update(users)
    .set({ notes })
    .where(and(eq(users.id, id), eq(users.role, "customer")));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "update_customer_notes", targetType: "customer", targetId: id });

  revalidatePath(`/admin/customers/${id}`);
  redirect(`/admin/customers/${id}?notes_updated=1`);
}

export async function updateMembership(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const customerId = Number(formData.get("customerId"));
  if (!id || !customerId) redirect("/admin/customers?error=invalid");

  const packageId = Number(formData.get("packageId"));
  const status = String(formData.get("status") || "active");
  const creditsRaw = String(formData.get("creditsRemaining") || "").trim();
  const creditsRemaining = creditsRaw === "" ? null : Number(creditsRaw);
  const startsAtValue = String(formData.get("startsAt") || "");
  const endsAtValue = String(formData.get("endsAt") || "");
  const billingType = String(formData.get("billingType") || "one_time");

  const startsAt = fromStudioTime(`${startsAtValue}T00:00`);
  const endsAt = fromStudioTime(`${endsAtValue}T23:59`);

  const invalid =
    !packageId ||
    !["active", "expired", "pending"].includes(status) ||
    isNaN(startsAt.getTime()) ||
    isNaN(endsAt.getTime()) ||
    endsAt.getTime() < startsAt.getTime() ||
    (creditsRaw !== "" && (isNaN(creditsRemaining as number) || (creditsRemaining as number) < 0));
  if (invalid) {
    redirect(`/admin/customers/${customerId}?error=membership_invalid`);
  }

  const existing = await db.query.memberships.findFirst({
    where: and(eq(memberships.id, id), eq(memberships.userId, customerId)),
    columns: { endsAt: true },
  });
  // The expiry cron only ever processes a membership whose
  // expiredEmailSentAt is null, and stamps it once done. If an admin
  // reactivates or extends a membership past that point, clear the stamp
  // so the cron expires it again when the new end date passes — otherwise
  // it would stay "active" forever. Likewise re-arm the 7-day reminder
  // when the end date moves.
  const stillRunning = status === "active" && endsAt.getTime() > Date.now();
  const endDateMoved = existing ? existing.endsAt.getTime() !== endsAt.getTime() : true;
  const expiryResets = {
    ...(stillRunning ? { expiredEmailSentAt: null } : {}),
    ...(stillRunning && endDateMoved ? { expiryReminderSentAt: null } : {}),
  };

  // "Frozen" isn't a choice on this form — it's only set via the dedicated
  // Freeze button — so any manual save here means the membership shouldn't
  // be left in a stuck frozen state. Also clears whatever schedule/start
  // date the customer originally requested at checkout — once an admin
  // manually sets the dates here, that original request is stale and would
  // otherwise keep showing next to the (now different) dates the admin set.
  await db
    .update(memberships)
    .set({
      packageId,
      status,
      creditsRemaining,
      startsAt,
      endsAt,
      billingType,
      frozenAt: null,
      requestedSlots: null,
      requestedStartDate: null,
      ...expiryResets,
    })
    .where(and(eq(memberships.id, id), eq(memberships.userId, customerId)));

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "update_membership",
    targetType: "membership",
    targetId: id,
    details: { customerId, packageId, status, creditsRemaining, startsAtValue, endsAtValue, billingType },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?membership_updated=1`);
}

/**
 * Admin-only pause: the membership stops being usable for booking (same as
 * any other non-"active" status) and its clock stops — the paused span gets
 * added back onto endsAt when resumed, so the customer doesn't lose any
 * paid-for time.
 */
export async function freezeMembership(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const customerId = Number(formData.get("customerId"));
  if (!id || !customerId) redirect("/admin/customers?error=invalid");

  const membership = await db.query.memberships.findFirst({
    where: and(eq(memberships.id, id), eq(memberships.userId, customerId)),
  });
  if (!membership || membership.frozenAt || membership.status !== "active") {
    redirect(`/admin/customers/${customerId}`);
  }

  await db
    .update(memberships)
    .set({ status: "frozen", frozenAt: new Date() })
    .where(eq(memberships.id, id));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "freeze_membership", targetType: "membership", targetId: id, details: { customerId } });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?membership_frozen=1`);
}

export async function unfreezeMembership(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const customerId = Number(formData.get("customerId"));
  if (!id || !customerId) redirect("/admin/customers?error=invalid");

  const membership = await db.query.memberships.findFirst({
    where: and(eq(memberships.id, id), eq(memberships.userId, customerId)),
  });
  if (!membership || !membership.frozenAt) {
    redirect(`/admin/customers/${customerId}`);
  }

  const frozenMs = Date.now() - membership.frozenAt!.getTime();
  const frozenDays = Math.max(0, Math.round(frozenMs / (24 * 60 * 60 * 1000)));
  const newEndsAt = new Date(membership.endsAt.getTime() + frozenDays * 24 * 60 * 60 * 1000);

  await db
    .update(memberships)
    .set({ status: "active", frozenAt: null, endsAt: newEndsAt })
    .where(eq(memberships.id, id));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "unfreeze_membership", targetType: "membership", targetId: id, details: { customerId, frozenDays } });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?membership_unfrozen=${frozenDays}`);
}

/**
 * Converts a trial (Drop-In) booking into a $20-off promo code, as an
 * alternative to an actual Stripe refund — only valid while the trial class
 * is within the last week and hasn't already been converted.
 */
/**
 * Creates the Stripe coupon + promotion code for a trial credit, registers
 * it in our own promoCodes table (scoped to just this customer, one use,
 * good toward any package except another Drop-In, and expiring at the end
 * of the day it's issued — see resolvePromoCode, which checks all of that
 * before ever consulting Stripe), and stamps it onto the membership.
 * Shared by issuing a code for the first time and by void-and-regenerate.
 */
async function createTrialCreditCode(
  customerId: number,
  membershipId: number,
  amountOffCents: number
): Promise<string> {
  const code = `TRIAL-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  // Same calendar day it's issued, end of day, studio-local time.
  const expiresAt = fromStudioTime(`${studioDateKey(new Date())}T23:59`);
  const expiresAtUnix = Math.floor(expiresAt.getTime() / 1000);
  let couponId: string;
  let promotionCodeId: string;
  try {
    const coupon = await (await getStripe()).coupons.create({
      amount_off: amountOffCents,
      currency: currencyCode().toLowerCase(),
      duration: "once",
      name: `Trial credit (membership #${membershipId})`,
    });
    couponId = coupon.id;
    const promotionCode = await (await getStripe()).promotionCodes.create({
      coupon: coupon.id,
      code,
      active: true,
      max_redemptions: 1,
      expires_at: expiresAtUnix,
    });
    promotionCodeId = promotionCode.id;
  } catch (err) {
    await logError({
      source: "issue_trial_credit",
      message: err instanceof Error ? err.message : String(err),
      context: { customerId, membershipId, amountOffCents },
    });
    redirect(`/admin/customers/${customerId}?error=trial_code_failed`);
  }

  const [promoCode] = await db
    .insert(promoCodes)
    .values({ code, stripeCouponId: couponId, stripePromotionCodeId: promotionCodeId, maxUsesPerCustomer: 1 })
    .returning();
  await db.insert(promoCodeCustomers).values({ promoCodeId: promoCode.id, userId: customerId });

  // Good toward any real package — not another Drop-In, which would just
  // give them another free trial instead of converting them.
  const eligiblePackages = await db.query.packages.findMany({
    where: and(eq(packages.active, true), eq(packages.isDropIn, false)),
    columns: { id: true },
  });
  if (eligiblePackages.length > 0) {
    await db
      .insert(promoCodePackages)
      .values(eligiblePackages.map((p) => ({ promoCodeId: promoCode.id, packageId: p.id })));
  }

  await db
    .update(memberships)
    .set({ trialCreditCode: code, trialCreditAmountCents: amountOffCents })
    .where(eq(memberships.id, membershipId));

  return code;
}

/**
 * Deactivates a trial credit's Stripe promotion code and removes our own
 * tracking row (same "no real delete, only deactivate" constraint as
 * deletePromoCode) — doesn't touch the membership's trialCreditCode itself,
 * callers clear that afterward.
 */
async function voidTrialCreditStripeObjects(code: string): Promise<void> {
  const promoCode = await db.query.promoCodes.findFirst({ where: eq(promoCodes.code, code) });
  if (!promoCode) return;
  try {
    await (await getStripe()).promotionCodes.update(promoCode.stripePromotionCodeId, { active: false });
  } catch (err) {
    await logError({
      source: "void_trial_credit",
      message: err instanceof Error ? err.message : String(err),
      context: { code, stripePromotionCodeId: promoCode.stripePromotionCodeId },
    });
  }
  await db.delete(promoCodes).where(eq(promoCodes.id, promoCode.id));
}

export async function issueTrialCreditCode(formData: FormData) {
  const admin = await requireAdmin();
  const customerId = Number(formData.get("customerId"));
  const membershipId = Number(formData.get("membershipId"));
  if (!customerId || !membershipId) redirect("/admin/customers?error=invalid");

  if (!(await stripeConfigured())) {
    redirect(`/admin/customers/${customerId}?error=stripe_not_configured`);
  }

  const membership = await db.query.memberships.findFirst({
    where: and(eq(memberships.id, membershipId), eq(memberships.userId, customerId)),
    with: { package: true },
  });
  if (!membership || membership.package.isDropIn === false || membership.trialCreditCode) {
    redirect(`/admin/customers/${customerId}`);
  }

  const trialBooking = await db.query.bookings.findFirst({
    where: and(eq(bookings.membershipId, membershipId), eq(bookings.status, "booked")),
    with: { session: true },
    orderBy: [desc(bookings.createdAt)],
  });
  const hoursSinceClass = trialBooking
    ? (Date.now() - trialBooking.session.startsAt.getTime()) / (60 * 60 * 1000)
    : null;
  if (hoursSinceClass === null || hoursSinceClass < 0 || hoursSinceClass > 24 * 7) {
    redirect(`/admin/customers/${customerId}?error=trial_window_expired`);
  }

  const amountOffCents = await getAmountPaidCents(membership);
  if (amountOffCents <= 0) redirect(`/admin/customers/${customerId}?error=trial_free`);
  const code = await createTrialCreditCode(customerId, membershipId, amountOffCents);

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "issue_trial_credit_code",
    targetType: "membership",
    targetId: membershipId,
    details: { customerId, code, amountOffCents },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?trial_code=${code}&trial_code_amount=${amountOffCents}`);
}

/**
 * Voids a previously-issued trial credit code (e.g. it turned out broken,
 * or the customer lost it) and immediately issues a fresh one in its place
 * — same amount, same membership, new code. Doesn't re-check the one-week
 * trial window: that gate is meant to stop issuing a code long after the
 * fact, not to block fixing one that was already (attemptedly) granted.
 */
export async function voidAndRegenerateTrialCreditCode(formData: FormData) {
  const admin = await requireAdmin();
  const customerId = Number(formData.get("customerId"));
  const membershipId = Number(formData.get("membershipId"));
  if (!customerId || !membershipId) redirect("/admin/customers?error=invalid");

  if (!(await stripeConfigured())) {
    redirect(`/admin/customers/${customerId}?error=stripe_not_configured`);
  }

  const membership = await db.query.memberships.findFirst({
    where: and(eq(memberships.id, membershipId), eq(memberships.userId, customerId)),
  });
  if (!membership || !membership.trialCreditCode) {
    redirect(`/admin/customers/${customerId}`);
  }

  const oldCode = membership.trialCreditCode!;
  const amountOffCents = membership.trialCreditAmountCents ?? 0;

  await voidTrialCreditStripeObjects(oldCode);
  await db
    .update(memberships)
    .set({ trialCreditCode: null, trialCreditAmountCents: null })
    .where(eq(memberships.id, membershipId));

  const newCode = await createTrialCreditCode(customerId, membershipId, amountOffCents);

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "void_and_regenerate_trial_credit_code",
    targetType: "membership",
    targetId: membershipId,
    details: { customerId, oldCode, newCode, amountOffCents },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?trial_code=${newCode}&trial_code_amount=${amountOffCents}`);
}

/**
 * Manually grants a customer a membership — e.g. comping a package, or
 * entering a customer's existing package from before they were on this
 * system. Rolls over any leftover credits from their prior membership(s)
 * first, same as a real purchase would.
 */
export async function createMembershipForCustomer(formData: FormData) {
  const admin = await requireAdmin();
  const customerId = Number(formData.get("customerId"));
  if (!customerId) redirect("/admin/customers?error=invalid");

  const packageId = Number(formData.get("packageId"));
  const status = String(formData.get("status") || "active");
  const creditsRaw = String(formData.get("creditsRemaining") || "").trim();
  const creditsRemaining = creditsRaw === "" ? null : Number(creditsRaw);
  const startsAtValue = String(formData.get("startsAt") || "");
  const endsAtValue = String(formData.get("endsAt") || "");
  const billingType = String(formData.get("billingType") || "manual");

  const startsAt = fromStudioTime(`${startsAtValue}T00:00`);
  const endsAt = fromStudioTime(`${endsAtValue}T23:59`);

  const invalid =
    !packageId ||
    !["active", "expired", "pending"].includes(status) ||
    isNaN(startsAt.getTime()) ||
    isNaN(endsAt.getTime()) ||
    endsAt.getTime() < startsAt.getTime() ||
    (creditsRaw !== "" && (isNaN(creditsRemaining as number) || (creditsRemaining as number) < 0));
  if (invalid) {
    redirect(`/admin/customers/${customerId}?error=membership_invalid`);
  }

  const customer = await db.query.users.findFirst({
    where: and(eq(users.id, customerId), eq(users.role, "customer")),
  });
  if (!customer) redirect("/admin/customers?error=invalid");

  await rolloverUnusedCredits(customerId);
  const [membership] = await db
    .insert(memberships)
    .values({
      userId: customerId,
      packageId,
      status,
      creditsRemaining,
      startsAt,
      endsAt,
      billingType,
    })
    .returning();

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "create_membership_for_customer",
    targetType: "membership",
    targetId: membership.id,
    details: { customerId, packageId, status, creditsRemaining, startsAtValue, endsAtValue, billingType },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  redirect(`/admin/customers/${customerId}?membership_created=1`);
}

export async function deleteCustomer(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const customer = await db.query.users.findFirst({ where: eq(users.id, id), columns: { name: true, email: true } });
  // Cascades their memberships, bookings, and waiver signature via FK.
  await db.delete(users).where(and(eq(users.id, id), eq(users.role, "customer")));
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "delete_customer",
    targetType: "customer",
    targetId: id,
    details: { name: customer?.name, email: customer?.email },
  });
  revalidatePath("/admin/customers");
  redirect("/admin/customers?deleted=1");
}

// ---------- Instructors ----------
export async function createInstructor(formData: FormData) {
  const admin = await requireAdmin();
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const password = String(formData.get("password") || "");
  const locationIds = formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));
  const payRate = parsePayRate(formData.get("payRate"));
  if (payRate === "invalid") redirect("/admin/instructors?error=pay_rate");

  const invalid = name.length < 2 || !email.includes("@") || password.length < 8 || locationIds.length === 0;
  if (invalid) {
    redirect("/admin/instructors?error=invalid");
  }
  // Phone is optional for instructors, but if given it must be a real number.
  const contactError = contactErrorCode({ name, email, phone, phoneOptional: true });
  if (contactError) redirect(`/admin/instructors?error=${contactError}`);

  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) {
    redirect("/admin/instructors?error=exists");
  }

  const passwordHash = await hashPassword(password);
  const [instructor] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      name,
      phone: phone ? formatPhone(phone) : null,
      role: "instructor",
      payRateCents: payRate,
    })
    .returning();

  await db
    .insert(instructorLocations)
    .values(locationIds.map((locationId) => ({ userId: instructor.id, locationId })));

  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "create_instructor", targetType: "instructor", targetId: instructor.id, details: { name, email } });

  revalidatePath("/admin/instructors");
  redirect("/admin/instructors?created=1");
}

/** "" → null (use the school default); a dollar amount → cents. */
function parsePayRate(value: FormDataEntryValue | null): number | null | "invalid" {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 10000) return "invalid";
  return Math.round(n * 100);
}

/** Sets an instructor's own pay per class, or clears it back to the default. */
export async function setInstructorPayRate(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const payRate = parsePayRate(formData.get("payRate"));
  if (!id) return;
  if (payRate === "invalid") redirect("/admin/instructors?error=pay_rate");
  const [updated] = await db
    .update(users)
    .set({ payRateCents: payRate })
    .where(and(eq(users.id, id), eq(users.role, "instructor")))
    .returning({ name: users.name });
  if (!updated) return;
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "set_instructor_pay_rate",
    targetType: "instructor",
    targetId: id,
    details: { name: updated.name, payRateCents: payRate },
  });
  revalidatePath("/admin/instructors");
  revalidatePath("/admin/instructor-pay");
  redirect("/admin/instructors?rateSaved=1");
}

export async function deleteInstructor(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const instructor = await db.query.users.findFirst({ where: eq(users.id, id), columns: { name: true, email: true } });
  await db.delete(users).where(and(eq(users.id, id), eq(users.role, "instructor")));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "delete_instructor", targetType: "instructor", targetId: id, details: { name: instructor?.name, email: instructor?.email } });
  revalidatePath("/admin/instructors");
  redirect("/admin/instructors?deleted=1");
}

// ---------- Manual payments (Zelle, Venmo, cash…) ----------
// Approved requests use billingType "zelle", which throughout the app means
// "a manual payment an admin verified" — whichever method was used.
export async function approveZellePayment(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;

  const request = await db.query.zellePayments.findFirst({
    where: eq(zellePayments.id, id),
    with: { package: true, user: true },
  });
  // Allow approving from "pending" or "rejected" (recovering from an
  // accidental reject) — just never re-grant on an already-approved one.
  if (!request || request.status === "approved") return;
  // The admin confirms what actually arrived (prefilled with what the
  // customer said they sent) — that's what Finances counts.
  const receivedRaw = String(formData.get("amountReceived") ?? "").replace(/[$,\s]/g, "");
  const receivedCents = receivedRaw === "" ? null : Math.round(Number(receivedRaw) * 100);
  const amountCents =
    receivedCents !== null && Number.isFinite(receivedCents) && receivedCents >= 0 ? receivedCents : request.amountCents;

  const requestedStartsAt = request.requestedStartDate
    ? fromStudioTime(`${request.requestedStartDate}T00:00`)
    : null;
  let requestedSlots: AttendanceSlot[] = [];
  try {
    if (request.requestedSlots) requestedSlots = JSON.parse(request.requestedSlots);
  } catch {
    requestedSlots = [];
  }
  const { startsAt, endsAt } = await computeMembershipWindow(
    request.userId,
    request.package.durationDays,
    request.package.isDropIn,
    requestedStartsAt,
    requestedSlots,
    request.package.credits
  );
  await rolloverUnusedCredits(request.userId);
  const creditsRemaining = await applyOwedCredits(request.userId, request.package.credits);
  const [membership] = await db
    .insert(memberships)
    .values({
      userId: request.userId,
      packageId: request.packageId,
      status: "active",
      creditsRemaining,
      startsAt,
      endsAt,
      startDateConfirmed: Boolean(requestedStartsAt) || requestedSlots.length > 0,
      requestedSlots: request.requestedSlots,
      requestedStartDate: request.requestedStartDate,
      billingType: "zelle",
    })
    .returning();

  await db
    .update(zellePayments)
    .set({ status: "approved", membershipId: membership.id, reviewedAt: new Date(), amountCents })
    .where(eq(zellePayments.id, id));

  // A referral confirmed when they submitted now waits on this Drop-In.
  if (request.referrerUserId && request.package.isDropIn) {
    await createPendingReferral({
      referrerUserId: request.referrerUserId,
      referredUserId: request.userId,
      membershipId: membership.id,
    });
  }

  // A Drop-In's class was picked (and its seat held) when the customer
  // submitted — approving the payment turns that hold into the booking.
  let bookedSessionId: number | null = null;
  if (request.sessionId && request.package.isDropIn) {
    const booked = await bookDropInClass({
      userId: request.userId,
      membershipId: membership.id,
      sessionId: request.sessionId,
    });
    if (booked) bookedSessionId = request.sessionId;
  }

  const baseUrl = (await currentBaseUrl());
  await sendPackagePurchaseEmail(request.user.email, {
    name: request.user.name,
    packageName: request.package.name,
    credits: request.package.credits,
    priceCents: request.package.priceCents,
    portalUrl: `${baseUrl}/portal`,
  });

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "approve_zelle_payment",
    targetType: "zelle_payment",
    targetId: id,
    details: {
      customerId: request.userId,
      membershipId: membership.id,
      amountCents,
      ...(request.amountSentCents !== null ? { customerSaidSentCents: request.amountSentCents } : {}),
      method: request.methodLabel ?? "Zelle",
      ...(request.sessionId ? { heldSessionId: request.sessionId, bookedSessionId } : {}),
    },
  });

  revalidatePath("/admin/zelle");
  revalidatePath("/portal/packages");
}

export async function rejectZellePayment(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  await db
    .update(zellePayments)
    .set({ status: "rejected", reviewedAt: new Date() })
    .where(and(eq(zellePayments.id, id), eq(zellePayments.status, "pending")));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "reject_zelle_payment", targetType: "zelle_payment", targetId: id });
  revalidatePath("/admin/zelle");
  revalidatePath("/portal/packages");
}

// ---------- Instructor pay ----------
export async function markInstructorPayout(formData: FormData) {
  const admin = await requireAdmin();
  const instructorId = Number(formData.get("instructorId"));
  const month = String(formData.get("month") || "");
  const status = formData.get("status") === "paid" ? "paid" : "due";
  const comments = String(formData.get("comments") || "").trim() || null;
  // Where to land afterward — defaults to the month just marked (old
  // behavior), but a caller marking a DIFFERENT month than the one
  // currently on screen (e.g. the all-months history list) passes this so
  // the admin lands back where they were instead of jumping to that month.
  const returnTo = String(formData.get("returnTo") || "").trim();
  if (!instructorId || !/^\d{4}-\d{2}$/.test(month)) {
    redirect("/admin/instructor-pay");
  }

  await db
    .insert(instructorPayouts)
    .values({ instructorId, month, status, comments, paidAt: status === "paid" ? new Date() : null })
    .onConflictDoUpdate({
      target: [instructorPayouts.instructorId, instructorPayouts.month],
      set: { status, comments, paidAt: status === "paid" ? new Date() : null },
    });

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "mark_instructor_payout",
    targetType: "instructor_payout",
    targetId: instructorId,
    details: { month, status },
  });

  revalidatePath("/admin/instructor-pay");
  if (returnTo.startsWith("/admin/instructor-pay")) {
    redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}saved=1`);
  }
  redirect(`/admin/instructor-pay?month=${month}&saved=1`);
}

// ---------- Location finances ----------
/**
 * Where to send the admin after a finances action — back to the studio tab
 * (and filters/sort) they were on, carried in a hidden "returnTo" field,
 * instead of the bare page, which defaults to the first studio. Only
 * same-page URLs are honored; any old saved/error flag is replaced.
 */
function financesRedirectUrl(formData: FormData, flag: string): string {
  const base = "/admin/location-finances";
  const returnTo = String(formData.get("returnTo") || "");
  const params =
    returnTo === base || returnTo.startsWith(`${base}?`)
      ? new URLSearchParams(returnTo.slice(base.length + 1))
      : new URLSearchParams();
  params.delete("saved");
  params.delete("error");
  const [key, value] = flag.split("=");
  params.set(key, value);
  return `${base}?${params.toString()}`;
}

/** Optional "Classes start" date on an expense form (YYYY-MM-DD), or null. */
function parseClassesStart(formData: FormData): string | null {
  const raw = String(formData.get("classesStart") || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) && !isNaN(Date.parse(raw)) ? raw : null;
}

export async function addLocationExpense(formData: FormData) {
  const admin = await requireAdmin();
  const locationId = Number(formData.get("locationId"));
  const date = String(formData.get("date") || "");
  const category = String(formData.get("category") || "").trim();
  const amountRaw = String(formData.get("amount") || "").trim();
  const amount = Number(amountRaw);
  const comment = String(formData.get("comment") || "").trim() || null;
  const classesStart = parseClassesStart(formData);

  const invalid =
    !locationId || !date || isNaN(Date.parse(date)) || !category || !amountRaw || isNaN(amount) || amount <= 0;
  if (invalid) {
    redirect(financesRedirectUrl(formData, "error=invalid"));
  }

  const [expense] = await db
    .insert(locationExpenses)
    .values({
      locationId,
      date,
      category,
      amountCents: Math.round(amount * 100),
      comment,
      classesStart,
    })
    .returning();

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "add_location_expense",
    targetType: "location_expense",
    targetId: expense.id,
    details: { locationId, date, category, amountCents: expense.amountCents, ...(classesStart ? { classesStart } : {}) },
  });

  revalidatePath("/admin/location-finances");
  redirect(financesRedirectUrl(formData, "saved=1"));
}

/**
 * One bill that covers every studio (insurance, software, shared
 * advertising, …) — entered once as a total with a category and split
 * evenly (to the cent) into one expense row per active studio, so each
 * studio's net carries its share. All shares are written in a single
 * INSERT, so they share the same createdAt — that (plus category and date)
 * is what ties them together as one entry for deletion and for the "split
 * across N studios" label in the ledger.
 */
export async function addSharedExpense(formData: FormData) {
  const admin = await requireAdmin();
  const date = String(formData.get("date") || "");
  const classesStart = parseClassesStart(formData);
  const amountRaw = String(formData.get("amount") || "").trim();
  const amount = Number(amountRaw);
  const comment = String(formData.get("comment") || "").trim() || null;
  const category = String(formData.get("category") || "").trim();

  if (!date || isNaN(Date.parse(date)) || !category || !amountRaw || isNaN(amount) || amount <= 0) {
    redirect(financesRedirectUrl(formData, "error=invalid"));
  }

  const studios = await db
    .select({ id: locations.id })
    .from(locations)
    .where(and(eq(locations.active, true), isNull(locations.archivedAt)))
    .orderBy(locations.id);
  if (studios.length === 0) redirect(financesRedirectUrl(formData, "error=no_studios"));

  const totalCents = Math.round(amount * 100);
  const base = Math.floor(totalCents / studios.length);
  const remainder = totalCents - base * studios.length;

  const inserted = await db
    .insert(locationExpenses)
    .values(
      studios.map((studio, i) => ({
        locationId: studio.id,
        date,
        category,
        amountCents: base + (i < remainder ? 1 : 0),
        comment,
        classesStart,
      }))
    )
    .returning({ id: locationExpenses.id });

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "add_shared_expense",
    targetType: "location_expense",
    targetId: inserted[0]?.id,
    details: { date, category, totalCents, studioIds: studios.map((s) => s.id), expenseIds: inserted.map((e) => e.id) },
  });

  revalidatePath("/admin/location-finances");
  redirect(financesRedirectUrl(formData, "saved=1"));
}

export async function deleteLocationExpense(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const expense = await db.query.locationExpenses.findFirst({ where: eq(locationExpenses.id, id) });
  if (!expense) return;
  // A shared (all-studio) expense is one entry split into several rows —
  // deleting any share removes the whole entry so the split never goes
  // lopsided. A regular expense just matches itself here.
  const deleted = await db
    .delete(locationExpenses)
    .where(
      and(
        eq(locationExpenses.createdAt, expense.createdAt),
        eq(locationExpenses.category, expense.category),
        eq(locationExpenses.date, expense.date)
      )
    )
    .returning({ id: locationExpenses.id });
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "delete_location_expense",
    targetType: "location_expense",
    targetId: id,
    details: deleted.length > 1 ? { deletedIds: deleted.map((d) => d.id) } : undefined,
  });
  revalidatePath("/admin/location-finances");
  redirect(financesRedirectUrl(formData, "saved=1"));
}

// Manual revenue entries — cash payments, ClassPass/Wellhub payouts, or
// anything else that doesn't flow through a Stripe/Zelle membership
// purchase and so wouldn't otherwise show up in the ledger.
export async function addLocationRevenue(formData: FormData) {
  const admin = await requireAdmin();
  const locationId = Number(formData.get("locationId"));
  const date = String(formData.get("date") || "");
  const customerName = String(formData.get("customerName") || "").trim();
  const amountRaw = String(formData.get("amount") || "").trim();
  const amount = Number(amountRaw);
  const comment = String(formData.get("comment") || "").trim() || null;
  const isCarryOver = formData.get("isCarryOver") === "on";

  const invalid =
    !locationId || !date || isNaN(Date.parse(date)) || !customerName || !amountRaw || isNaN(amount) || amount <= 0;
  if (invalid) {
    redirect(financesRedirectUrl(formData, "error=invalid"));
  }

  const [revenue] = await db
    .insert(locationRevenueHistory)
    .values({
      locationId,
      date,
      customerName,
      amountCents: Math.round(amount * 100),
      comment,
      isCarryOver,
    })
    .returning();

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "add_location_revenue",
    targetType: "location_revenue",
    targetId: revenue.id,
    details: { locationId, date, customerName, amountCents: revenue.amountCents },
  });

  revalidatePath("/admin/location-finances");
  redirect(financesRedirectUrl(formData, "saved=1"));
}

export async function deleteLocationRevenue(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  await db.delete(locationRevenueHistory).where(eq(locationRevenueHistory.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "delete_location_revenue", targetType: "location_revenue", targetId: id });
  revalidatePath("/admin/location-finances");
  redirect(financesRedirectUrl(formData, "saved=1"));
}

// ---------- Bulk email ----------
export async function sendAdminBulkEmail(formData: FormData) {
  const admin = await requireAdmin();
  const subject = String(formData.get("subject") || "").trim();
  const body = String(formData.get("body") || "").trim();
  const locationIdRaw = String(formData.get("locationId") || "").trim();
  const locationId = locationIdRaw ? Number(locationIdRaw) : null;

  if (!subject || !body) {
    redirect("/admin?error=email_invalid");
  }

  // "One customer…" — a single email to just that person.
  if (formData.get("audience") === "one") {
    const customerId = Number(formData.get("customerId"));
    const customer = customerId
      ? await db.query.users.findFirst({
          where: and(eq(users.id, customerId), eq(users.role, "customer")),
          columns: { id: true, name: true, email: true },
        })
      : null;
    if (!customer) redirect("/admin?error=email_no_customer");

    const sender = await studioSender();
    await sendSingleEmail(sender.from, customer.email, subject, body, sender.replyTo);
    await logAudit({
      actorId: admin.userId,
      actorName: admin.name,
      action: "send_admin_customer_email",
      targetType: "customer",
      targetId: customer.id,
      details: { subject },
    });
    redirect(`/admin?email_sent_to=${encodeURIComponent(customer.name)}`);
  }

  const customers = await db.query.users.findMany({
    where: locationId
      ? and(
          eq(users.role, "customer"),
          inArray(
            users.id,
            db
              .select({ userId: userLocations.userId })
              .from(userLocations)
              .where(eq(userLocations.locationId, locationId))
          )
        )
      : eq(users.role, "customer"),
    columns: { email: true },
  });
  const recipients = customers.map((c) => c.email);
  if (recipients.length === 0) {
    redirect("/admin?error=email_no_recipients");
  }

  const sender = await studioSender();
  const { sent } = await sendBulkEmail(sender.from, recipients, subject, body, sender.replyTo);

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "send_admin_bulk_email",
    targetType: "location",
    targetId: locationId ?? undefined,
    details: { subject, recipientCount: sent },
  });

  redirect(`/admin?email_sent=${sent}`);
}

export async function sendAdminCustomerEmail(formData: FormData) {
  const admin = await requireAdmin();
  const customerId = Number(formData.get("customerId"));
  const subject = String(formData.get("subject") || "").trim();
  const body = String(formData.get("body") || "").trim();
  const redirectQuery = String(formData.get("redirectQuery") || "");

  const params = new URLSearchParams(redirectQuery);

  if (!customerId || !subject || !body) {
    params.set("error", "email_invalid");
    redirect(`/admin/customers?${params.toString()}`);
  }

  const customer = await db.query.users.findFirst({
    where: and(eq(users.id, customerId), eq(users.role, "customer")),
  });
  if (!customer) {
    params.set("error", "email_invalid");
    redirect(`/admin/customers?${params.toString()}`);
  }

  const sender = await studioSender();
    await sendSingleEmail(sender.from, customer.email, subject, body, sender.replyTo);

  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "send_admin_customer_email",
    targetType: "customer",
    targetId: customerId,
    details: { subject },
  });

  params.set("email_sent", "1");
  redirect(`/admin/customers?${params.toString()}`);
}
