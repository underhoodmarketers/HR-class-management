import "server-only";
import { and, count, eq, gt, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { db } from "@/db";
import { bookings, classSessions, locationExpenses, locationRevenueHistory, locations, memberships, promoCodeRedemptions, users, zellePayments } from "@/db/schema";
import { fromStudioTime, studioDateKey, monthLabel, formatDay, formatMoney } from "./utils";
import { getSettings } from "./settings";

export type LedgerRow = {
  date: Date;
  type: "Revenue" | "Expense";
  description: string;
  amountCents: number; // signed: positive for revenue, negative for expense
  expenseId?: number; // present only for deletable manual expense rows
  revenueId?: number; // present only for deletable manual revenue rows
  customerId?: number; // present only for rows tied to a real customer account
  category?: string; // present only on Expense rows — the manual category, or "Instructor" for live-computed pay
  sharedAcross?: number; // present only on a share of an expense split across several studios (e.g. insurance)
  carryOver?: boolean; // a manual entry paid in an earlier year — listed, not counted as revenue
  source?: RevenueSource; // present only on Revenue rows
  promo?: boolean; // bought with a promo code — kept in the list even when it came to $0
};

/** Where a revenue row's money came from, for the Finances breakdown. */
export type RevenueSource = "Card payments" | "Zelle & other manual payments" | "Manual entries";

/** One package's value still to be used after a year boundary. */
export type CarryOverRow = {
  membershipId: number;
  customerId: number;
  customerName: string;
  packageName: string;
  /** "3 of 12 classes left", "unlimited, 41 days left". */
  remaining: string;
  /** This studio's share of the unused value. */
  valueCents: number;
  splitAcross: number;
};

// Some imported sheet comments have embedded newlines — collapse to a
// single line so table rows stay one line tall.
const clean = (s: string) => s.replace(/\s*\n+\s*/g, " ").trim();

// Splits a purchase's revenue evenly across a customer's studios (rounded to
// the cent, remainder distributed to the first few so the shares always sum
// back to the original total exactly).
function splitEvenly(totalCents: number, n: number): number[] {
  const base = Math.floor(totalCents / n);
  const remainder = totalCents - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < remainder ? 1 : 0));
}

/**
 * Builds each studio's full revenue/expense ledger — shared by the admin
 * finances page and its CSV export, so both always agree on what counts.
 */
export async function getLocationLedgers() {
  const now = new Date();
  const defaultRateCents = (await getSettings()).instructorRateCents;
  // Instructors with their own pay rate; everyone else gets the default.
  const ownRates = new Map(
    (
      await db.query.users.findMany({
        where: and(eq(users.role, "instructor"), isNotNull(users.payRateCents)),
        columns: { id: true, payRateCents: true },
      })
    ).map((u) => [u.id, u.payRateCents!])
  );
  const rateForSession = (s: { assignedInstructorId: number | null }) =>
    (s.assignedInstructorId !== null ? ownRates.get(s.assignedInstructorId) : undefined) ?? defaultRateCents;

  const [allLocations, sessions, expenses, revenueHistory, candidateMemberships, approvedZellePayments] = await Promise.all([
    db.select().from(locations),
    db.query.classSessions.findMany({
      where: and(lt(classSessions.startsAt, now), eq(classSessions.canceled, false)),
    }),
    db.query.locationExpenses.findMany(),
    db.query.locationRevenueHistory.findMany(),
    db.query.memberships.findMany({
      where: and(lt(memberships.createdAt, now), inArray(memberships.billingType, ["one_time", "recurring", "zelle"])),
      with: {
        package: true,
        user: { columns: { name: true }, with: { locations: true } },
      },
    }),
    db.query.zellePayments.findMany({
      where: eq(zellePayments.status, "approved"),
      columns: { membershipId: true, amountCents: true },
    }),
  ]);

  // A membership only represents real, already-collected revenue if it went
  // through actual payment processing (Stripe or an approved Zelle) — an
  // admin can type "one_time"/"recurring"/"zelle" as the billing type when
  // manually backfilling a customer's pre-existing package (e.g. onboarding
  // them from paper records), which isn't a new sale. Those customers'
  // real historical payment already lives in locationRevenueHistory, so
  // counting the backfilled membership here too would double it.
  const zelleApprovedMembershipIds = new Set(
    approvedZellePayments.map((z) => z.membershipId).filter((id): id is number => id !== null)
  );
  // A Zelle payment can differ from the package's list price (a discount, a
  // partial/negotiated amount, etc.), and unlike Stripe that exact amount is
  // stored locally — use it instead of assuming list price. Stripe purchases
  // record their real charge (net of promo codes) in amountPaidCents; older
  // rows without it fall back to list price (see getAmountPaidCents).
  const zelleAmountByMembershipId = new Map(
    approvedZellePayments
      .filter((z): z is typeof z & { membershipId: number } => z.membershipId !== null)
      .map((z) => [z.membershipId, z.amountCents])
  );
  // Which promo code (if any) each membership was bought with, so the row
  // can show it — and a 100%-off booking still appears, at $0.
  const promoRedemptions = await db.query.promoCodeRedemptions.findMany({
    where: isNotNull(promoCodeRedemptions.membershipId),
    columns: { membershipId: true },
    with: { promoCode: { columns: { code: true } } },
  });
  const promoCodeByMembershipId = new Map(
    promoRedemptions.map((r) => [r.membershipId as number, r.promoCode.code])
  );
  const liveMemberships = candidateMemberships.filter(
    (m) => m.stripeSessionId !== null || zelleApprovedMembershipIds.has(m.id)
  );

  // A Drop-In is one specific class, not an ongoing multi-studio membership —
  // its revenue belongs entirely to whichever studio the customer actually
  // booked, not split across every studio they happen to have as a
  // preference. Falls back to the usual split if it hasn't been booked yet
  // (we don't know the studio until then).
  const dropInMembershipIds = liveMemberships
    .filter((m) => m.package.isDropIn)
    .map((m) => m.id);
  const dropInBookings =
    dropInMembershipIds.length > 0
      ? await db.query.bookings.findMany({
          where: and(inArray(bookings.membershipId, dropInMembershipIds), eq(bookings.status, "booked")),
          with: { session: { columns: { locationId: true, startsAt: true } } },
          orderBy: [bookings.createdAt],
        })
      : [];
  const dropInLocationByMembershipId = new Map<number, number>();
  const dropInClassStartByMembershipId = new Map<number, Date>();
  for (const b of dropInBookings) {
    if (b.membershipId !== null && !dropInLocationByMembershipId.has(b.membershipId)) {
      dropInLocationByMembershipId.set(b.membershipId, b.session.locationId);
      dropInClassStartByMembershipId.set(b.membershipId, b.session.startsAt);
    }
  }

  // An expense entered once for every studio (e.g. insurance) is stored as
  // one row per studio, all written in the same INSERT — so same createdAt,
  // category and date. Count each group so its shares can say so.
  const expenseGroupKey = (e: (typeof expenses)[number]) => `${e.createdAt.getTime()}|${e.category}|${e.date}`;
  const expenseGroupSize = new Map<string, number>();
  for (const e of expenses) {
    expenseGroupSize.set(expenseGroupKey(e), (expenseGroupSize.get(expenseGroupKey(e)) ?? 0) + 1);
  }

  const rows = allLocations
    .map((location) => {
      const ledger: LedgerRow[] = [];

      for (const r of revenueHistory.filter((r) => r.locationId === location.id)) {
        ledger.push({
          date: fromStudioTime(`${r.date}T12:00`),
          type: "Revenue",
          description: clean(
            r.customerName ? r.customerName + (r.comment ? ` (${r.comment})` : "") : r.comment || "Registration"
          ),
          amountCents: r.amountCents,
          revenueId: r.id,
          source: "Manual entries",
          ...(r.isCarryOver ? { carryOver: true } : {}),
        });
      }
      for (const m of liveMemberships) {
        const paidCents = m.amountPaidCents ?? (m.billingType === "zelle" ? zelleAmountByMembershipId.get(m.id) ?? m.package.priceCents : m.package.priceCents);
        // Classes starting in a later year count in that year (see revenueDate).
        const date = revenueDate(m, dropInClassStartByMembershipId.get(m.id));
        const listCents = m.package.priceCents;
        const promoCode = promoCodeByMembershipId.get(m.id);
        const promoNote = promoCode
          ? ` (code ${promoCode}: ${formatMoney(listCents)} → ${formatMoney(paidCents)})`
          : m.amountPaidCents != null && m.amountPaidCents < listCents
            ? ` (discounted: ${formatMoney(listCents)} → ${formatMoney(paidCents)})`
            : "";
        const promo = promoNote !== "" || undefined;
        const paidNote = promoNote + (date === m.createdAt ? "" : ` (paid ${formatDay(m.createdAt)}, ${studioYear(m.createdAt)})`);

        const bookedLocationId =
          m.package.isDropIn ? dropInLocationByMembershipId.get(m.id) : undefined;
        if (bookedLocationId !== undefined) {
          if (bookedLocationId !== location.id) continue; // this Drop-In's class was booked at a different studio
          ledger.push({
            date,
            type: "Revenue",
            description: `${m.user.name} — ${m.package.name}${paidNote}`,
            amountCents: paidCents,
            customerId: m.userId,
            source: m.stripeSessionId !== null ? "Card payments" : "Zelle & other manual payments",
            promo,
          });
          continue;
        }

        const locIds = [...new Set(m.user.locations.map((l) => l.locationId))].sort((a, b) => a - b);
        const idx = locIds.indexOf(location.id);
        if (idx === -1) continue; // this customer's studios don't include this one

        const shares = splitEvenly(paidCents, locIds.length);
        ledger.push({
          date,
          type: "Revenue",
          description:
            (locIds.length > 1
              ? `${m.user.name} — ${m.package.name} (split across ${locIds.length} studios)`
              : `${m.user.name} — ${m.package.name}`) + paidNote,
          amountCents: shares[idx],
          customerId: m.userId,
          source: m.stripeSessionId !== null ? "Card payments" : "Zelle & other manual payments",
          promo,
        });
      }
      for (const e of expenses.filter((e) => e.locationId === location.id)) {
        const groupSize = expenseGroupSize.get(expenseGroupKey(e)) ?? 1;
        // A bill paid in one year for classes starting in a later year
        // counts in that later year, on the classes' start date.
        const paidOn = fromStudioTime(`${e.date}T12:00`);
        const movesYear = e.classesStart !== null && Number(e.classesStart.slice(0, 4)) > Number(e.date.slice(0, 4));
        ledger.push({
          date: movesYear ? fromStudioTime(`${e.classesStart}T12:00`) : paidOn,
          type: "Expense",
          description: clean(
            e.category +
              (e.comment ? ` — ${e.comment}` : "") +
              (groupSize > 1 ? ` (split across ${groupSize} studios)` : "") +
              (movesYear ? ` (paid ${formatDay(paidOn)}, ${e.date.slice(0, 4)})` : "")
          ),
          amountCents: -e.amountCents,
          expenseId: e.id,
          category: e.category,
          ...(groupSize > 1 ? { sharedAcross: groupSize } : {}),
        });
      }

      // Instructor pay, computed live from completed classes — one line per
      // month so a year of activity doesn't collapse into a single row.
      const classesByMonth = new Map<string, number>();
      const payByMonth = new Map<string, number>();
      for (const s of sessions.filter((s) => s.locationId === location.id)) {
        const key = studioDateKey(s.startsAt).slice(0, 7);
        classesByMonth.set(key, (classesByMonth.get(key) ?? 0) + 1);
        payByMonth.set(key, (payByMonth.get(key) ?? 0) + rateForSession(s));
      }
      for (const [monthKey, count] of classesByMonth) {
        ledger.push({
          date: fromStudioTime(`${monthKey}-01T12:00`),
          type: "Expense",
          description: `Instructor pay — ${monthLabel(monthKey)} (${count} class${count === 1 ? "" : "es"})`,
          amountCents: -(payByMonth.get(monthKey) ?? 0),
          category: "Instructor",
        });
      }

      // Drop $0 rows (comps, unpaid marketplace signups) — not real studio
      // revenue for this ledger — except promo-code bookings, which stay
      // listed at what they actually paid. Actual ClassPass/Wellhub earnings
      // (non-zero, imported separately from their payout reports) still show.
      const cleaned = ledger.filter((row) => row.amountCents !== 0 || row.promo);
      cleaned.sort((a, b) => a.date.getTime() - b.date.getTime());

      // Carry-over entries were income in an earlier year.
      const totalRevenueCents = cleaned
        .filter((r) => r.type === "Revenue" && !r.carryOver)
        .reduce((sum, r) => sum + r.amountCents, 0);
      const totalExpenseCents = -cleaned.filter((r) => r.type === "Expense").reduce((sum, r) => sum + r.amountCents, 0);
      const netCents = totalRevenueCents - totalExpenseCents;

      return { location, ledger: cleaned, totalRevenueCents, totalExpenseCents, netCents };
    })
    .filter((r) => r.ledger.length > 0);

  return rows;
}

/**
 * The date a package's revenue counts on: its purchase date, unless its
 * classes start in a later calendar year (e.g. bought in December for a
 * January start) — then the start date, so it counts in that year. For a
 * Drop-In, "start" is its booked class.
 */
export function revenueDate(m: { createdAt: Date; startsAt: Date }, dropInClassStart?: Date): Date {
  const start = dropInClassStart ?? m.startsAt;
  return studioYear(start) > studioYear(m.createdAt) ? start : m.createdAt;
}

/** Midnight on Jan 1 of a year, studio time. */
export function yearStart(year: number): Date {
  return fromStudioTime(`${year}-01-01T00:00`);
}

/** The studio-time calendar year of an instant. */
export function studioYear(d: Date): number {
  return Number(studioDateKey(d).slice(0, 4));
}

/**
 * Packages paid for and started before Jan 1 of `year` that still have
 * classes (or, for unlimited packages, days) left on that date — money
 * received in the previous year for classes taken in this one. (Packages
 * starting on or after Jan 1 count as that year's revenue instead.) Per studio, using the same
 * paid amounts and studio split as the ledger. When the boundary is still
 * in the future this is a projection from today's bookings.
 */
export async function getCarryOverInto(year: number): Promise<Map<number, CarryOverRow[]>> {
  const boundary = yearStart(year);
  const now = new Date();

  const [candidates, approvedZelle] = await Promise.all([
    db.query.memberships.findMany({
      where: and(
        lt(memberships.createdAt, boundary),
        gt(memberships.endsAt, boundary),
        inArray(memberships.billingType, ["one_time", "recurring", "zelle"])
      ),
      with: { package: true, user: { columns: { name: true }, with: { locations: true } } },
    }),
    db.query.zellePayments.findMany({
      where: eq(zellePayments.status, "approved"),
      columns: { membershipId: true, amountCents: true },
    }),
  ]);
  const zelleById = new Map(
    approvedZelle.filter((z) => z.membershipId !== null).map((z) => [z.membershipId as number, z.amountCents])
  );
  // Same rule as the ledger: only memberships that were really paid for.
  const paid = candidates.filter((m) => m.stripeSessionId !== null || zelleById.has(m.id));
  if (paid.length === 0) return new Map();

  // Classes already booked after the boundary used credits that belong to
  // the new year; count them back in. Makeup-credit bookings don't draw on
  // the package.
  const later = await db
    .select({ membershipId: bookings.membershipId, n: count() })
    .from(bookings)
    .innerJoin(classSessions, eq(classSessions.id, bookings.sessionId))
    .where(
      and(
        inArray(bookings.membershipId, paid.map((m) => m.id)),
        eq(bookings.status, "booked"),
        eq(bookings.fromMakeupCredit, false),
        gte(classSessions.startsAt, boundary)
      )
    )
    .groupBy(bookings.membershipId);
  const bookedAfter = new Map(later.map((r) => [r.membershipId as number, r.n]));

  // A Drop-In belongs to the studio of its booked class.
  const dropInLoc = new Map<number, number>();
  const dropInStart = new Map<number, Date>();
  const dropIns = paid.filter((m) => m.package.isDropIn).map((m) => m.id);
  if (dropIns.length > 0) {
    for (const b of await db.query.bookings.findMany({
      where: and(inArray(bookings.membershipId, dropIns), eq(bookings.status, "booked")),
      with: { session: { columns: { locationId: true, startsAt: true } } },
      orderBy: [bookings.createdAt],
    })) {
      if (b.membershipId !== null && !dropInLoc.has(b.membershipId)) {
        dropInLoc.set(b.membershipId, b.session.locationId);
        dropInStart.set(b.membershipId, b.session.startsAt);
      }
    }
  }

  const byLocation = new Map<number, CarryOverRow[]>();
  const add = (locationId: number, row: CarryOverRow) => {
    const list = byLocation.get(locationId) ?? [];
    list.push(row);
    byLocation.set(locationId, list);
  };
  const DAY = 86400000;

  for (const m of paid) {
    const paidCents = m.amountPaidCents ?? (m.billingType === "zelle" ? zelleById.get(m.id) ?? m.package.priceCents : m.package.priceCents);
    // Packages whose classes start in the new year are counted as that
    // year's revenue already, so they aren't a carry-over.
    if (revenueDate(m, dropInStart.get(m.id)) >= boundary) continue;
    let fraction: number;
    let remaining: string;
    if (m.package.credits !== null) {
      const left = (m.creditsRemaining ?? 0) + (bookedAfter.get(m.id) ?? 0);
      if (left <= 0) continue;
      fraction = Math.min(1, left / m.package.credits);
      remaining = `${left} of ${m.package.credits} class${m.package.credits === 1 ? "" : "es"} left`;
    } else {
      const total = m.endsAt.getTime() - m.startsAt.getTime();
      const after = m.endsAt.getTime() - boundary.getTime();
      if (total <= 0 || after <= 0) continue;
      fraction = Math.min(1, after / total);
      remaining = `unlimited, ${Math.round(after / DAY)} days left`;
    }
    const valueCents = Math.round(paidCents * fraction);
    if (valueCents <= 0) continue;

    const base = {
      membershipId: m.id,
      customerId: m.userId,
      customerName: m.user.name,
      packageName: m.package.name,
      remaining: boundary > now ? `${remaining} (as of today)` : remaining,
    };
    const dropInLocation = m.package.isDropIn ? dropInLoc.get(m.id) : undefined;
    if (dropInLocation !== undefined) {
      add(dropInLocation, { ...base, valueCents, splitAcross: 1 });
      continue;
    }
    const locIds = [...new Set(m.user.locations.map((l) => l.locationId))].sort((a, b) => a - b);
    if (locIds.length === 0) continue;
    const shares = splitEvenly(valueCents, locIds.length);
    locIds.forEach((loc, i) => add(loc, { ...base, valueCents: shares[i], splitAcross: locIds.length }));
  }
  for (const list of byLocation.values()) list.sort((a, b) => b.valueCents - a.valueCents);
  return byLocation;
}
