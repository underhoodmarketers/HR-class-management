import { NextRequest, NextResponse } from "next/server";
import { currentBaseUrl } from "@/lib/tenant";
import crypto from "crypto";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { db } from "@/db";
import { memberships, packages, promoCodes, promoCodeRedemptions, users, dropInInvites } from "@/db/schema";
import { getStripe, stripeWebhookSecret } from "@/lib/stripe";
import { rolloverUnusedCredits, applyOwedCredits, computeMembershipWindow, packageShareOfCharge, type AttendanceSlot } from "@/lib/queries";
import { sendPackagePurchaseEmail, sendDropInInviteEmail } from "@/lib/email";
import { fromStudioTime } from "@/lib/utils";
import { promoClassWindowBounds } from "@/lib/promoCodes";
import { bookDropInClass } from "@/lib/dropInClasses";
import { createPendingReferral } from "@/lib/referrals";
import { logError } from "@/lib/logging";
import { loadStudioLocale } from "@/lib/settings";

function parseSlots(raw: string | undefined): AttendanceSlot[] {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export const runtime = "nodejs";

async function notifyPurchase(userId: number, pkg: { name: string; credits: number | null; priceCents: number }) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) return;
  const baseUrl = (await currentBaseUrl());
  await sendPackagePurchaseEmail(user.email, {
    name: user.name,
    packageName: pkg.name,
    credits: pkg.credits,
    priceCents: pkg.priceCents,
    portalUrl: `${baseUrl}/portal`,
  });
}

type FriendInvite = { name: string; phone: string; email: string };

/**
 * Creates a pending invite for each friend a Drop-In credit was bought for,
 * and emails them a link to it. A friend's own account (and their share of
 * the credits) isn't created until they complete that invite — they need
 * their own login to book, separate from the buyer's.
 */
async function inviteDropInFriends(
  inviterUserId: number,
  packageId: number,
  friends: FriendInvite[],
  sessionId: number | null
) {
  if (friends.length === 0) return;
  const [inviter, baseUrl] = [
    await db.query.users.findFirst({ where: eq(users.id, inviterUserId), columns: { name: true } }),
    (await currentBaseUrl()),
  ];
  const inviterName = inviter?.name ?? "A friend";

  for (const friend of friends) {
    const token = crypto.randomBytes(24).toString("hex");
    await db.insert(dropInInvites).values({
      token,
      inviterUserId,
      packageId,
      friendName: friend.name,
      friendPhone: friend.phone,
      friendEmail: friend.email,
      // The group's class — holds this friend's seat until they accept.
      sessionId,
    });
    try {
      await sendDropInInviteEmail(friend.email, {
        friendName: friend.name,
        inviterName,
        inviteUrl: `${baseUrl}/invite/${token}`,
      });
    } catch (err) {
      console.error(`Failed to send Drop-In invite email to ${friend.email}:`, err);
      await logError({
        source: "drop_in_invite_email",
        message: err instanceof Error ? err.message : String(err),
        context: { inviterUserId, friendEmail: friend.email },
      });
    }
  }
}

export async function POST(req: NextRequest) {
  await loadStudioLocale(); // dates and prices in the school's time zone and currency
  // Each school's Stripe account sends to its own address, so the school
  // (and its signing secret) comes from the address this arrived on.
  const secret = await stripeWebhookSecret();
  if (!secret) {
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  const body = await req.text();
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = (await getStripe()).webhooks.constructEvent(body, signature, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logError({ source: "stripe_webhook_signature", message });
    return NextResponse.json(
      { error: `Webhook signature verification failed: ${message}` },
      { status: 400 }
    );
  }

  if (event.type === "checkout.session.completed") {
    const checkout = event.data.object as Stripe.Checkout.Session;
    const userId = Number(checkout.metadata?.userId);
    const packageId = Number(checkout.metadata?.packageId);
    const billingType = checkout.metadata?.billingType === "recurring" ? "recurring" : "one_time";

    if (userId && packageId) {
      // Idempotency: skip if we've already recorded this checkout.
      const already = await db.query.memberships.findFirst({
        where: eq(memberships.stripeSessionId, checkout.id),
      });

      if (!already) {
        const pkg = await db.query.packages.findFirst({
          where: eq(packages.id, packageId),
        });
        if (pkg) {
          // Queues behind any real package the customer is still using —
          // see computeMembershipWindow. A Drop-In is exempt either way. A
          // start date and weekly schedule picked at checkout are honored
          // on top of that — the schedule makes the end date count real
          // scheduled classes instead of a flat calendar estimate.
          const requestedStartDate = checkout.metadata?.startDate
            ? fromStudioTime(`${checkout.metadata.startDate}T00:00`)
            : null;
          const slots = parseSlots(checkout.metadata?.slots);
          let { startsAt, endsAt } = await computeMembershipWindow(
            userId,
            pkg.durationDays,
            pkg.isDropIn,
            requestedStartDate,
            slots,
            pkg.credits
          );

          // A Drop-In bought with a class-window promo code (e.g. a trial
          // week) is only good for a class inside that window — so the
          // membership runs exactly for it instead of the usual 30 days.
          const checkoutPromoCodeId = Number(checkout.metadata?.promoCodeId);
          let promoClassWindow = false;
          if (checkoutPromoCodeId && pkg.isDropIn) {
            const promo = await db.query.promoCodes.findFirst({
              where: eq(promoCodes.id, checkoutPromoCodeId),
              columns: { classWindowStart: true, classWindowEnd: true },
            });
            if (promo?.classWindowStart && promo.classWindowEnd) {
              ({ startsAt, endsAt } = promoClassWindowBounds({
                start: promo.classWindowStart,
                end: promo.classWindowEnd,
              }));
              promoClassWindow = true;
            }
          }

          // A Drop-In bought in quantity > 1 can be split with friends —
          // each friend gets their own invite (and, once accepted, their
          // own account + 1 credit) instead of a share landing directly on
          // the buyer's membership.
          const quantity = Math.max(Number(checkout.metadata?.quantity) || 1, 1);
          const dropInSessionId = Number(checkout.metadata?.sessionId) || null;
          let friends: FriendInvite[] = [];
          try {
            friends = checkout.metadata?.friends ? JSON.parse(checkout.metadata.friends) : [];
          } catch {
            friends = [];
          }
          const grossCredits = pkg.credits === null ? null : pkg.credits * quantity;
          const friendCount = grossCredits === null ? 0 : Math.min(friends.length, Math.max(grossCredits - 1, 0));
          const buyerCredits = grossCredits === null ? null : grossCredits - friendCount;

          await rolloverUnusedCredits(userId);

          let membershipId: number | null = null;
          if (buyerCredits === null || buyerCredits > 0) {
            const creditsRemaining = await applyOwedCredits(userId, buyerCredits); // null = unlimited
            const [membership] = await db
              .insert(memberships)
              .values({
                userId,
                packageId,
                status: "active",
                creditsRemaining,
                startsAt,
                endsAt,
                startDateConfirmed: Boolean(requestedStartDate) || slots.length > 0 || promoClassWindow,
                requestedSlots: slots.length > 0 ? JSON.stringify(slots) : null,
                requestedStartDate: checkout.metadata?.startDate || null,
                stripeSessionId: checkout.id,
                stripeSubscriptionId:
                  typeof checkout.subscription === "string" ? checkout.subscription : null,
                billingType,
                amountPaidCents: packageShareOfCharge(checkout.amount_total, checkout.amount_subtotal, pkg.priceCents * quantity),
              })
              .returning();
            membershipId = membership.id;

            // A referral confirmed at checkout waits on this Drop-In: the
            // referrer earns a free class once this person attends.
            const referrerUserId = Number(checkout.metadata?.referrerUserId) || null;
            if (referrerUserId && pkg.isDropIn) {
              await createPendingReferral({ referrerUserId, referredUserId: userId, membershipId });
            }

            // A Drop-In is bought for one specific class — book it now, as
            // part of the payment, so the buyer leaves checkout booked.
            if (dropInSessionId && pkg.isDropIn) {
              const booked = await bookDropInClass({ userId, membershipId, sessionId: dropInSessionId });
              if (!booked) {
                await logError({
                  source: "drop_in_checkout_booking",
                  message: "Paid Drop-In's class was canceled or already started — left unbooked",
                  context: { userId, membershipId, sessionId: dropInSessionId, checkoutId: checkout.id },
                });
              }
            }
          }

          // Only the initial checkout counts as a redemption — autopay
          // renewals reapply the same discount automatically, not a new use.
          const promoCodeId = Number(checkout.metadata?.promoCodeId);
          if (promoCodeId && membershipId) {
            await db.insert(promoCodeRedemptions).values({
              promoCodeId,
              userId,
              membershipId,
            });
          }

          await inviteDropInFriends(userId, packageId, friends.slice(0, friendCount), dropInSessionId);

          await notifyPurchase(userId, {
            name: pkg.name,
            credits: grossCredits,
            priceCents: pkg.priceCents * quantity,
          });
        }
      }
    }
  }

  // Subscription renewals: the first invoice for a new subscription is
  // covered by checkout.session.completed above, so only act on later
  // billing cycles here to avoid granting the first period twice.
  if (event.type === "invoice.paid") {
    const invoice = event.data.object as Stripe.Invoice;
    if (invoice.billing_reason === "subscription_cycle" && invoice.subscription) {
      const subscriptionId =
        typeof invoice.subscription === "string" ? invoice.subscription : invoice.subscription.id;

      // Idempotency: skip if we've already recorded this invoice.
      const already = await db.query.memberships.findFirst({
        where: eq(memberships.stripeSessionId, invoice.id),
      });

      if (!already) {
        const subscription = await (await getStripe()).subscriptions.retrieve(subscriptionId);
        const userId = Number(subscription.metadata?.userId);
        const packageId = Number(subscription.metadata?.packageId);

        if (userId && packageId) {
          const pkg = await db.query.packages.findFirst({
            where: eq(packages.id, packageId),
          });
          if (pkg) {
            const { startsAt, endsAt } = await computeMembershipWindow(userId, pkg.durationDays, pkg.isDropIn);
            await rolloverUnusedCredits(userId);
            const creditsRemaining = await applyOwedCredits(userId, pkg.credits);
            await db.insert(memberships).values({
              userId,
              packageId,
              status: "active",
              creditsRemaining,
              startsAt,
              endsAt,
              stripeSessionId: invoice.id,
              stripeSubscriptionId: subscriptionId,
              billingType: "recurring",
              amountPaidCents: packageShareOfCharge(invoice.total, invoice.subtotal, pkg.priceCents),
            });
            await notifyPurchase(userId, pkg);
          }
        }
      }
    }
  }

  return NextResponse.json({ received: true });
}
