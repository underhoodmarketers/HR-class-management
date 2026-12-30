import "server-only";
import { and, asc, count, eq, gt, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookings, classSessions, memberships, packages, referrals, signupAttempts, userLocations, users } from "@/db/schema";
import { normalizePhone } from "./contact";
import { logAudit, logError } from "./logging";
import { sendSingleEmail, studioSender } from "./email";
import { DROP_IN_PACKAGE_NAME, formatDay, fromStudioTime, studioDateKey } from "./utils";

// Repeated guessing of a referrer's last 4 digits is capped per buyer
// (reusing the signup-attempts table, keyed by buyer rather than IP).
const LOOKUP_LIMIT = 10;
const LOOKUP_WINDOW_MS = 15 * 60 * 1000;

const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * Customers whose name matches what the buyer typed: every word typed is
 * the start of a word in their name ("priya" or "priya sh" finds "Priya
 * Shah"), case and punctuation ignored. Never the buyer themselves.
 */
async function findNameMatches(name: string, buyerUserId: number) {
  const typed = tokens(name);
  if (typed.length === 0 || typed.join("").length < 2) return [];
  const customers = await db
    .select({ id: users.id, name: users.name, phone: users.phone })
    .from(users)
    .where(eq(users.role, "customer"));
  return customers.filter((c) => {
    if (c.id === buyerUserId) return false;
    const words = tokens(c.name);
    return typed.every((t) => words.some((w) => w.startsWith(t)));
  });
}

/** "Priya Shah" → "Priya S." — all a buyer is ever shown about their referrer. */
const shortName = (full: string) => {
  const [first, ...rest] = full.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
};

async function alreadyReferred(buyerUserId: number) {
  const existing = await db.query.referrals.findFirst({ where: eq(referrals.referredUserId, buyerUserId) });
  return Boolean(existing);
}

async function overLookupLimit(buyerUserId: number) {
  const key = `ref:${buyerUserId}`;
  const since = new Date(Date.now() - LOOKUP_WINDOW_MS);
  const [{ n }] = await db
    .select({ n: count() })
    .from(signupAttempts)
    .where(and(eq(signupAttempts.ip, key), gte(signupAttempts.createdAt, since)));
  if (n >= LOOKUP_LIMIT) return true;
  await db.insert(signupAttempts).values({ ip: key });
  return false;
}

/**
 * Step 1 of the referral field: is there a customer by that name? Says only
 * yes or no — never who, how many, or anything about them.
 */
export async function checkReferrerName(
  buyerUserId: number,
  name: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (await alreadyReferred(buyerUserId)) {
    return { ok: false, error: "You've already been referred once — thanks for coming back!" };
  }
  if (await overLookupLimit(buyerUserId)) {
    return { ok: false, error: "Too many tries — please wait a few minutes and try again." };
  }
  const matches = await findNameMatches(name, buyerUserId);
  if (matches.length === 0) {
    return { ok: false, error: "We couldn't find a member by that name. Check the spelling or try their full name." };
  }
  return { ok: true };
}

/**
 * Step 2: the buyer confirms the referrer's last 4 phone digits. Only a
 * match on name AND digits identifies them; the buyer then sees just their
 * first name and last initial. Also used again at checkout, so nothing the
 * browser sends is trusted on its own.
 */
export async function resolveReferrer(
  buyerUserId: number,
  name: string,
  last4: string,
  opts: { countAttempt?: boolean } = {}
): Promise<{ ok: true; referrerUserId: number; displayName: string } | { ok: false; error: string }> {
  const digits = last4.replace(/\D/g, "");
  if (digits.length !== 4) return { ok: false, error: "Enter the last 4 digits of their phone number." };
  if (await alreadyReferred(buyerUserId)) {
    return { ok: false, error: "You've already been referred once — thanks for coming back!" };
  }
  if (opts.countAttempt !== false && (await overLookupLimit(buyerUserId))) {
    return { ok: false, error: "Too many tries — please wait a few minutes and try again." };
  }
  const matches = (await findNameMatches(name, buyerUserId)).filter(
    (c) => c.phone && normalizePhone(c.phone).endsWith(digits)
  );
  if (matches.length === 0) {
    return { ok: false, error: "Those digits don't match a member by that name." };
  }
  if (matches.length > 1) {
    return { ok: false, error: "More than one member matches — try their full name, or ask the studio to add the referral." };
  }
  return { ok: true, referrerUserId: matches[0].id, displayName: shortName(matches[0].name) };
}

/**
 * Records a referral once the referred person's Drop-In exists (card
 * payment succeeded, or Zelle approved). Pending until they attend.
 * Ignored if they were already referred or would be referring themselves.
 */
export async function createPendingReferral(opts: {
  referrerUserId: number;
  referredUserId: number;
  membershipId: number;
}): Promise<void> {
  if (opts.referrerUserId === opts.referredUserId) return;
  await db
    .insert(referrals)
    .values({ ...opts, status: "pending" })
    .onConflictDoNothing({ target: referrals.referredUserId });
}

type RewardOutcome =
  | { kind: "package"; membershipId: number; packageName: string; creditAdded: boolean; endsAtBefore: Date; endsAtAfter: Date | null }
  | { kind: "makeup" };

/**
 * The referrer's reward: one extra class on their own package, plus its
 * expiry moved out to the date of their next scheduled class after it
 * (at their preferred studios), so there's a class day left to use it on.
 * The package is their current one (started, not expired); failing that a
 * frozen one, then one queued to start. An unlimited package gets just the
 * extension. Someone with no package at all gets a banked makeup credit
 * instead, which they can use once they buy one.
 */
async function grantReferralReward(referrerUserId: number): Promise<RewardOutcome> {
  const now = new Date();
  const candidates = await db
    .select({
      id: memberships.id,
      status: memberships.status,
      startsAt: memberships.startsAt,
      endsAt: memberships.endsAt,
      creditsRemaining: memberships.creditsRemaining,
      packageName: packages.name,
    })
    .from(memberships)
    .innerJoin(packages, eq(packages.id, memberships.packageId))
    .where(
      and(
        eq(memberships.userId, referrerUserId),
        ne(packages.name, DROP_IN_PACKAGE_NAME),
        or(and(eq(memberships.status, "active"), gt(memberships.endsAt, now)), eq(memberships.status, "frozen"))
      )
    )
    .orderBy(asc(memberships.startsAt));
  const pkg =
    candidates.find((m) => m.status === "active" && m.startsAt <= now) ??
    candidates.find((m) => m.status === "frozen") ??
    candidates.find((m) => m.status === "active");

  if (!pkg) {
    await db
      .update(users)
      .set({ makeupCredits: sql`${users.makeupCredits} + 1` })
      .where(eq(users.id, referrerUserId));
    return { kind: "makeup" };
  }

  // Their next class after the package's current last day, at the studios
  // they attend (any studio if they haven't picked one).
  const studios = (
    await db.select({ id: userLocations.locationId }).from(userLocations).where(eq(userLocations.userId, referrerUserId))
  ).map((l) => l.id);
  const [next] = await db
    .select({ startsAt: classSessions.startsAt })
    .from(classSessions)
    .where(
      and(
        gt(classSessions.startsAt, pkg.endsAt),
        eq(classSessions.canceled, false),
        studios.length > 0 ? inArray(classSessions.locationId, studios) : undefined
      )
    )
    .orderBy(asc(classSessions.startsAt))
    .limit(1);
  const endsAtAfter = next ? fromStudioTime(`${studioDateKey(next.startsAt)}T23:59`) : null;

  const creditAdded = pkg.creditsRemaining !== null;
  await db
    .update(memberships)
    .set({
      ...(creditAdded ? { creditsRemaining: sql`${memberships.creditsRemaining} + 1` } : {}),
      ...(endsAtAfter && endsAtAfter > pkg.endsAt ? { endsAt: endsAtAfter, expiryReminderSentAt: null } : {}),
    })
    .where(eq(memberships.id, pkg.id));

  return {
    kind: "package",
    membershipId: pkg.id,
    packageName: pkg.packageName,
    creditAdded,
    endsAtBefore: pkg.endsAt,
    endsAtAfter: endsAtAfter && endsAtAfter > pkg.endsAt ? endsAtAfter : null,
  };
}

/**
 * Daily: a pending referral whose Drop-In class has happened earns the
 * referrer a free class on their package plus an extension to their next
 * class date (see grantReferralReward), and a thank-you email. One whose
 * Drop-In ran out without a class attended, or with nothing booked ahead,
 * is voided. Returns how many were rewarded and voided.
 */
export async function processReferralRewards(): Promise<{ rewarded: number; voided: number }> {
  const now = new Date();
  const pending = await db.query.referrals.findMany({
    where: eq(referrals.status, "pending"),
    with: {
      referrer: { columns: { id: true, name: true, email: true } },
      referred: { columns: { name: true } },
      membership: { columns: { id: true, endsAt: true } },
    },
  });
  let rewarded = 0;
  let voided = 0;

  for (const r of pending) {
    const membershipId = r.membership?.id;
    const attended = membershipId
      ? await db
          .select({ id: bookings.id })
          .from(bookings)
          .innerJoin(classSessions, eq(classSessions.id, bookings.sessionId))
          .where(
            and(
              eq(bookings.membershipId, membershipId),
              eq(bookings.status, "booked"),
              eq(classSessions.canceled, false),
              lt(classSessions.endsAt, now)
            )
          )
          .limit(1)
      : [];

    if (attended.length > 0) {
      // Claim it first so a re-run can never pay the same referral twice.
      const claimed = await db
        .update(referrals)
        .set({ status: "rewarded", resolvedAt: now })
        .where(and(eq(referrals.id, r.id), eq(referrals.status, "pending")))
        .returning({ id: referrals.id });
      if (claimed.length === 0) continue;
      const outcome = await grantReferralReward(r.referrerUserId);
      await logAudit({
        actorId: r.referrerUserId,
        actorName: "Referral reward",
        action: "referral_rewarded",
        targetType: "customer",
        targetId: r.referrerUserId,
        details: { referralId: r.id, referredUserId: r.referredUserId, ...outcome },
      });
      try {
        const firstName = r.referrer.name.split(" ")[0];
        const friend = r.referred.name.split(" ")[0];
        const what =
          outcome.kind === "makeup"
            ? "we've added a free class to your account. It never expires and is used automatically the next time you have an active package and book a class."
            : `we've added a free class to your ${outcome.packageName}${
                outcome.creditAdded ? "" : " (your unlimited classes continue)"
              }${outcome.endsAtAfter ? ` and extended it to ${formatDay(outcome.endsAtAfter)} so you have time to use it` : ""}.`;
        const sender = await studioSender();
        await sendSingleEmail(
          sender.from,
          r.referrer.email,
          "Thanks for the referral — a free class is on us!",
          `Hi ${firstName},\n\n${friend} came to class thanks to you, so ${what}\n\nThank you for sharing ${sender.name}!\n\nThe ${sender.name} team`,
          sender.replyTo
        );
      } catch (err) {
        await logError({
          source: "referral_reward_email",
          message: err instanceof Error ? err.message : String(err),
          context: { referralId: r.id },
        });
      }
      rewarded++;
      continue;
    }

    // Not attended yet: still waiting while the Drop-In is open or a class
    // is booked ahead; void once it has ended with nothing to show for it.
    const dropInEnded = !r.membership || r.membership.endsAt.getTime() < now.getTime() - 24 * 60 * 60 * 1000;
    if (!dropInEnded) continue;
    const bookedAhead = membershipId
      ? await db
          .select({ id: bookings.id })
          .from(bookings)
          .innerJoin(classSessions, eq(classSessions.id, bookings.sessionId))
          .where(
            and(
              eq(bookings.membershipId, membershipId),
              eq(bookings.status, "booked"),
              eq(classSessions.canceled, false),
              gte(classSessions.endsAt, now)
            )
          )
          .limit(1)
      : [];
    if (bookedAhead.length > 0) continue;
    await db
      .update(referrals)
      .set({ status: "void", resolvedAt: now })
      .where(and(eq(referrals.id, r.id), eq(referrals.status, "pending")));
    voided++;
  }

  return { rewarded, voided };
}

/** For the admin customer page: who referred them, and whom they referred. */
export async function getReferralSummary(userId: number) {
  const [referredBy, referred] = await Promise.all([
    db.query.referrals.findFirst({
      where: eq(referrals.referredUserId, userId),
      with: { referrer: { columns: { id: true, name: true } } },
    }),
    db.query.referrals.findMany({
      where: eq(referrals.referrerUserId, userId),
      with: { referred: { columns: { id: true, name: true } } },
    }),
  ]);
  return { referredBy: referredBy ?? null, referred };
}
