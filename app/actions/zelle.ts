"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { packages, paymentMethods, zellePayments } from "@/db/schema";
import { requireUser } from "@/lib/guards";
import { resolveAttendanceSlots, resolveStartDate, type AttendanceSlot } from "@/lib/queries";
import { validateDropInClass } from "@/lib/dropInClasses";
import { resolveReferrer } from "@/lib/referrals";

/**
 * A customer says they've paid (or will pay) with one of the school's
 * manual methods — Zelle, Venmo, cash… An admin approves it on the
 * Payments page, which grants the membership.
 */
export async function requestManualPayment(formData: FormData) {
  const session = await requireUser();
  const packageId = Number(formData.get("packageId"));
  const confirmationNumber = String(formData.get("confirmationNumber") || "").trim().slice(0, 100) || null;

  const method = await db.query.paymentMethods.findFirst({
    where: eq(paymentMethods.id, Number(formData.get("paymentMethodId")) || 0),
  });
  if (!method || !method.active) redirect("/portal/packages?error=method_unavailable");
  const isCash = method.kind === "cash";
  if ((method.askForReference || method.kind === "zelle") && !confirmationNumber) {
    redirect("/portal/packages?error=payment_reference_required");
  }
  // Sent-ahead methods (Zelle, Venmo…): the customer confirms they've
  // already sent the money and says how much.
  let amountSentCents: number | null = null;
  if (!isCash) {
    if (formData.get("sentConfirmed") !== "yes") redirect("/portal/packages?error=payment_not_sent");
    amountSentCents = Math.round(Number(String(formData.get("amountSent") || "").replace(/[$,\s]/g, "")) * 100);
    if (!Number.isFinite(amountSentCents) || amountSentCents <= 0 || amountSentCents > 10_000_00) {
      redirect("/portal/packages?error=payment_amount_invalid");
    }
  }

  const pkg = await db.query.packages.findFirst({
    where: eq(packages.id, packageId),
    with: { locations: true },
  });
  if (!pkg || !pkg.active) redirect("/portal/packages?error=unavailable");

  let rawSlots: AttendanceSlot[] = [];
  try {
    const raw = String(formData.get("slots") || "");
    if (raw) rawSlots = JSON.parse(raw);
  } catch {
    rawSlots = [];
  }
  const resolvedSlots = await resolveAttendanceSlots(pkg, rawSlots);
  const resolvedStartDate = resolveStartDate(resolvedSlots, String(formData.get("startDate") || ""));

  // A Drop-In is bought for one specific class. Its seat is held from now
  // (counted against capacity) and booked when an admin approves.
  let sessionId: number | null = null;
  if (pkg.isDropIn) {
    sessionId = Number(formData.get("sessionId")) || null;
    if (!sessionId) redirect("/portal/packages?error=drop_in_class_required");
    const classCheck = await validateDropInClass({ packageId: pkg.id, sessionId, seatsNeeded: 1 });
    if (!classCheck.ok) redirect("/portal/packages?error=drop_in_class_unavailable");
  }

  // Optional Drop-In referral, confirmed in the form by name + last 4.
  let referrerUserId: number | null = null;
  const referralName = String(formData.get("referralName") || "").trim();
  if (pkg.isDropIn && referralName) {
    const resolved = await resolveReferrer(
      session.userId,
      referralName,
      String(formData.get("referralLast4") || ""),
      { countAttempt: false }
    );
    if (!resolved.ok) redirect("/portal/packages?error=referral_invalid");
    referrerUserId = resolved.referrerUserId;
  }

  await db.insert(zellePayments).values({
    userId: session.userId,
    packageId: pkg.id,
    amountCents: pkg.priceCents,
    amountSentCents,
    paymentMethodId: method.id,
    methodLabel: method.label,
    confirmationNumber,
    status: "pending",
    requestedSlots: resolvedSlots.length > 0 ? JSON.stringify(resolvedSlots) : null,
    requestedStartDate: resolvedStartDate,
    sessionId,
    referrerUserId,
  });

  revalidatePath("/portal/packages");
  redirect(`/portal/packages?paymentRequested=${encodeURIComponent(method.label)}`);
}
