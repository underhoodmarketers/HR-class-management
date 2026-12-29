"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { packages, zellePayments } from "@/db/schema";
import { requireUser } from "@/lib/guards";
import { resolveAttendanceSlots, resolveStartDate, type AttendanceSlot } from "@/lib/queries";
import { validateDropInClass } from "@/lib/dropInClasses";
import { resolveReferrer } from "@/lib/referrals";
import { DROP_IN_PACKAGE_NAME } from "@/lib/utils";

export async function requestZellePayment(formData: FormData) {
  const session = await requireUser();
  const packageId = Number(formData.get("packageId"));
  const confirmationNumber = String(formData.get("confirmationNumber") || "").trim() || null;

  if (!confirmationNumber) {
    redirect("/portal/packages?error=zelle_confirmation_required");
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
  if (pkg.name === DROP_IN_PACKAGE_NAME) {
    sessionId = Number(formData.get("sessionId")) || null;
    if (!sessionId) redirect("/portal/packages?error=drop_in_class_required");
    const classCheck = await validateDropInClass({ packageId: pkg.id, sessionId, seatsNeeded: 1 });
    if (!classCheck.ok) redirect("/portal/packages?error=drop_in_class_unavailable");
  }

  // Optional Drop-In referral, confirmed in the form by name + last 4.
  let referrerUserId: number | null = null;
  const referralName = String(formData.get("referralName") || "").trim();
  if (pkg.name === DROP_IN_PACKAGE_NAME && referralName) {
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
    confirmationNumber,
    status: "pending",
    requestedSlots: resolvedSlots.length > 0 ? JSON.stringify(resolvedSlots) : null,
    requestedStartDate: resolvedStartDate,
    sessionId,
    referrerUserId,
  });

  revalidatePath("/portal/packages");
  redirect("/portal/packages?zelleRequested=1");
}
